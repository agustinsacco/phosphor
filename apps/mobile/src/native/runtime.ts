import type { NativeFetch } from './http'
import type {
  MobileHostPorts,
  MobileIdentity,
  MobileLifecycle,
  MobileMachine,
  MobileSession,
} from '../data/host-transport'
import type { FrameSocket } from '@phosphor/shared/host-protocol'
import { createNativeAccount, type NativeAccountPorts } from './account'
import { createApprovalGate, type LocalAuthPorts } from './approval'
import { ensureClient } from './client-registration'
import type { NativeConfig } from './config'
import {
  createControlClient,
  revokeClientWithToken,
  type ControlFailureCode,
} from './control-client'
import { createGoTrue } from './gotrue'
import { createHaptics, type HapticPorts } from './haptics'
import { createNativeIdentity, type RandomSource } from './identity-crypto'
import { createLaneActivity, type LiveActivityPorts } from './live-activity'
import { createPushOptIn, type DevicePushToken, type PushPorts } from './push'
import { createSessionVault, type SecureKeyValue } from './session-vault'
import type { AuthSessionResult } from './sign-in'

/** Every native capability the runtime binds; `expo-runtime.ts` supplies the real ones. */
export interface NativeRuntimePorts {
  config: NativeConfig
  fetch: NativeFetch
  random: RandomSource
  secureStore: SecureKeyValue
  openAuthSession(url: string, redirectUrl: string): Promise<AuthSessionResult>
  dismissAuthSession?(): void
  socket(url: string): Promise<FrameSocket>
  lifecycle: MobileLifecycle
  localAuth: LocalAuthPorts
  haptics: HapticPorts
  push: Omit<PushPorts, 'register' | 'unregister'>
  liveActivity: LiveActivityPorts
  /** This install's label in Control's device list, e.g. "Phosphor on iPhone". */
  clientLabel: string
  now(): number
}

/** Control codes as `createHostConnection` reads grant failures (same map as Desktop). */
export function grantError(code: ControlFailureCode): Error {
  return new Error(
    code === 'not-found' ? 'grant-refused' : code === 'forbidden' ? 'account-disabled' : code,
  )
}

type Account = ReturnType<typeof createNativeAccount>
/** Scope retries as well as initial calls. The account vault already orders writes before logout. */
function accountScope(
  ports: NativeRuntimePorts,
  account: Account,
  identity: MobileIdentity,
  current: () => boolean,
) {
  const { control, check } = scopedControl(ports, account, identity, current)
  const registered = () => {
    check()
    const session = account.session()
    if (!session?.clientId) throw new Error('Client unavailable.')
    return { ...session, clientId: session.clientId } satisfies MobileSession
  }
  return {
    current,
    control,
    ensureClient: () =>
      ensureClient({
        control,
        current: () => {
          check()
          return account.session()?.clientId ?? null
        },
        save: (id) => {
          check()
          return account.setClientId(id)
        },
        label: ports.clientLabel,
      }),
    clientPorts() {
      const session = registered()
      return {
        session,
        identity,
        lifecycle: ports.lifecycle,
        socket: ports.socket,
        now: ports.now,
        async issueGrant(request: Parameters<typeof control.issueGrant>[0]) {
          if (registered().clientId !== session.clientId || request.clientId !== session.clientId)
            throw new Error('Client changed.')
          const result = await control.issueGrant(request)
          check()
          if (!result.ok) throw grantError(result.code)
          return result.value
        },
      }
    },
    push: createPushOptIn({
      ...ports.push,
      ...(ports.config.nativePush
        ? {
            register: async (token: DevicePushToken) =>
              (await control.registerPush(registered().clientId, token)).ok,
            unregister: async () => (await control.unregisterPush(registered().clientId)).ok,
          }
        : {}),
    }),
  }
}

export function composeNativeRuntime(ports: NativeRuntimePorts) {
  const { config } = ports
  const identity = createNativeIdentity(ports.random)
  const trace = () => identity.randomHex(8)
  const controlPorts = { controlUrl: config.controlUrl, fetch: ports.fetch, trace }
  const accountPorts: NativeAccountPorts = {
    auth: createGoTrue(config.supabase, ports.fetch, ports.now),
    vault: createSessionVault(ports.secureStore),
    random: ports.random,
    openAuthSession: ports.openAuthSession,
    dismissAuthSession: ports.dismissAuthSession,
    revokeClient: (token, clientId) => revokeClientWithToken(controlPorts, token, clientId),
    now: ports.now,
  }
  const account = createNativeAccount(accountPorts)
  let generation = 0,
    previous = ''
  account.subscribe(() => {
    const s = account.session(),
      key = JSON.stringify([s?.ownerId, s?.sessionId])
    if (key !== previous) {
      generation++
      previous = key
    }
  })
  function scope(valid: () => boolean = () => true) {
    const bound = generation
    return accountScope(
      ports,
      account,
      identity,
      () => bound === generation && !!account.session() && valid(),
    )
  }
  return {
    config,
    account,
    identity,
    scope,
    lifecycle: ports.lifecycle,
    /** The Host socket opener this runtime was composed with (the web shell's broker dials it). */
    socket: ports.socket,
    activitySupported: ports.liveActivity.supported,
    ensureClient: () => scope().ensureClient(),
    hostPorts(machine: MobileMachine, changed: () => void): MobileHostPorts | null {
      return account.session()?.clientId ? { ...scope().clientPorts(), machine, changed } : null
    },
    approval: createApprovalGate(ports.localAuth),
    haptic: createHaptics(ports.haptics),
    push: { enable: () => scope().push.enable(), disable: () => scope().push.disable() },
    laneActivity: createLaneActivity(ports.liveActivity),
  }
}

export type NativeRuntime = ReturnType<typeof composeNativeRuntime>

function scopedControl(
  ports: NativeRuntimePorts,
  account: Account,
  identity: MobileIdentity,
  current: () => boolean,
) {
  function check() {
    if (!current()) throw new Error('Session changed.')
  }
  const token = async (force: boolean) => {
    check()
    const result = await (force ? account.unauthorized() : account.accessToken())
    check()
    return result
  }
  const control = createControlClient({
    controlUrl: ports.config.controlUrl,
    trace: () => identity.randomHex(8),
    fetch: async (url, init) => {
      check()
      const response = await ports.fetch(url, init)
      check()
      return response
    },
    auth: {
      accessToken: () => token(false),
      unauthorized: () => token(true),
      expire: () => {
        check()
        return account.expire()
      },
    },
  })
  return { control, check }
}
