import type { ControlEvents, RemoteControl } from '@phosphor/remote-api/control-port'
import type { AccountView } from '@phosphor/shared/account'
import type { BrainAccess } from '@phosphor/shared/brain-access'
import type {
  GrantIssueResponse,
  MachineView,
  MachinesResponse,
} from '@phosphor/shared/control-api'
import type { ControlResult as IpcControlResult } from '@phosphor/shared/ipc'
import { boundGrant } from '../data/host-grant'
import { privateEndpoint } from '../data/host-transport'
import type { NativeAccountState } from '../native/account'
import type { ControlResult } from '../native/control-client'
import type { NativeRuntime } from '../native/runtime'

export const SIGNED_OUT_TEXT = 'Sign in to continue.'
const UNAVAILABLE_TEXT = 'Control request unavailable.'
const FORGETS_TEXT = 'Secure storage refused: this sign-in ends when the app closes.'

/** Contract §2.3: the native account as the shared account view. No token is in it. */
export function accountView(state: NativeAccountState): AccountView {
  switch (state.status) {
    case 'restoring':
    case 'signing-in':
      return { account: { status: 'signing-in' } }
    case 'signed-out':
      return {
        account: { status: 'signed-out', ...(state.message ? { error: state.message } : {}) },
      }
    case 'signed-in':
      return {
        account: {
          status: 'signed-in',
          user: { login: state.user.login, name: state.user.name, email: null },
          remembered: state.remembered,
          ...(state.remembered ? {} : { storageNote: FORGETS_TEXT }),
        },
      }
  }
}

/** The native result as the IPC result, with the PWA's fixed texts (never peer text). */
export function toIpc<T, R extends object>(
  result: ControlResult<T>,
  map: (value: T) => R,
): IpcControlResult<R> {
  if (result.ok) return { ok: true, ...map(result.value) }
  return {
    ok: false,
    error: {
      code: result.code,
      message: result.code === 'signed-out' ? SIGNED_OUT_TEXT : UNAVAILABLE_TEXT,
    },
  }
}
const same = <T extends object>(value: T) => value
const signedOut = () => ({ ok: false as const, code: 'signed-out' as const })

/**
 * An endpoint `hostEndpoint` would throw on under Hermes' URL reads as no address, so the
 * adapter's reconcile shows the machine as unreachable instead of failing every Host.
 */
function admissibleMachines(response: MachinesResponse): MachinesResponse {
  const machines: MachineView[] = response.machines.map((machine) =>
    machine.endpoint === null || privateEndpoint(machine.endpoint)
      ? machine
      : { ...machine, endpoint: null },
  )
  return { ...response, machines }
}

type Triple = [owner: string | null, session: string | null, client: string | null]
const tripleOf = (runtime: NativeRuntime): Triple => {
  const s = runtime.account.session()
  return [s?.ownerId ?? null, s?.sessionId ?? null, s?.clientId ?? null]
}
const sameTriple = (a: Triple, b: Triple) => a.every((value, i) => value === b[i])

type Scoped = <T>(
  call: (scope: ReturnType<NativeRuntime['scope']>) => Promise<ControlResult<T>>,
) => Promise<ControlResult<T>>

/** The directory and machine management (decisions Q6), each bound to the caller's owner. */
function directory(scoped: Scoped) {
  return {
    machines: async () =>
      toIpc(await scoped((scope) => scope.control.machines()), admissibleMachines),
    lookup: async (code: string) =>
      toIpc(await scoped((scope) => scope.control.lookupEnrollment(code)), same),
    approve: async (code: string, label: string) =>
      toIpc(await scoped((scope) => scope.control.approveEnrollment(code, label)), same),
    rename: async (id: string, label: string) =>
      toIpc(await scoped((scope) => scope.control.renameMachine(id, label)), same),
    setMachineReach: async (id: string, enabled: boolean) =>
      toIpc(await scoped((scope) => scope.control.setMachineReach(id, enabled)), same),
    remove: async (id: string) =>
      toIpc(await scoped((scope) => scope.control.removeMachine(id)), () => ({})),
  } satisfies Partial<RemoteControl>
}

/** Grants for this install's client; Brain and configure are refused (decisions Q1/Q5). */
function grants(runtime: NativeRuntime, active: () => boolean) {
  return {
    configure(..._: Parameters<RemoteControl['configure']>): void {
      throw new Error('grant-refused')
    },
    async grant(hostId: string, brainAccess?: readonly BrainAccess[]) {
      if (brainAccess?.length) throw new Error('grant-refused')
      if (!active()) throw new Error('offline')
      const ports = runtime.scope().clientPorts()
      return ports.issueGrant({ hostId, clientId: ports.session.clientId })
    },
    /** Added to the adapter's own target check: claims bind this owner, session and client. */
    async checkGrant(value: GrantIssueResponse, machine: MachineView) {
      const s = runtime.account.session()
      if (!s?.clientId) throw new Error('signed-out')
      await boundGrant(
        value,
        machine,
        { ownerId: s.ownerId, sessionId: s.sessionId, clientId: s.clientId },
        runtime.identity,
        Date.now,
      )
    },
  }
}

/**
 * Contract §2: the remote adapter's Control port over the native account and Bearer Control.
 * Tokens stay in `runtime`; the adapter sees only the client id and an authority generation.
 */
export function createBearerControl(
  runtime: NativeRuntime,
  events: ControlEvents,
  /** Foreground and connected: a backgrounded phone dials nothing (STATE.md T6). */
  active: () => boolean = () => true,
): RemoteControl & ReturnType<typeof grants> & { cancelSignIn(): void } {
  let generation = 0
  let triple = tripleOf(runtime)
  let stopped = false
  const view = () => accountView(runtime.account.state())
  /** Calls bind the account generation they start under; a later owner sees `signed-out`. */
  const scoped: Scoped = async (call) => {
    if (stopped || !runtime.account.session()) return signedOut()
    try {
      return await call(runtime.scope())
    } catch {
      return signedOut()
    }
  }
  function observe() {
    if (stopped) return
    const next = tripleOf(runtime)
    if (!sameTriple(next, triple)) {
      triple = next
      generation++
      events.invalidate(next[0])
    }
    events.changed(view())
  }
  const unsubscribe = runtime.account.subscribe(observe)
  return {
    view,
    session: () => {
      const s = runtime.account.session()
      return s?.clientId ? { clientId: s.clientId } : null
    },
    generation: () => generation,
    async refresh() {
      if (stopped || !runtime.account.session()) return
      const ensured = await runtime.ensureClient().catch(() => null)
      if (ensured && !ensured.ok && ensured.code === 'offline') throw new Error('offline')
      observe()
    },
    signIn() {
      // The outcome arrives through the account subscription; a failure is its signed-out view.
      runtime.account.signIn().catch(() => undefined)
      return view()
    },
    cancelSignIn: () => runtime.account.cancelSignIn(),
    async signOut() {
      await runtime.account.signOut()
      return view()
    },
    invalidate() {
      generation++
      events.invalidate(null)
    },
    dispose() {
      stopped = true
      unsubscribe()
    },
    ...directory(scoped),
    ...grants(runtime, active),
  }
}
export type BearerControl = ReturnType<typeof createBearerControl>
