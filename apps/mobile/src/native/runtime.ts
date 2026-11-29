import type {
  MobileHostPorts,
  MobileIdentity,
  MobileLifecycle,
  MobileMachine,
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
  fetch: typeof fetch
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
type Control = ReturnType<typeof createControlClient>

/**
 * MobileHostPorts for one directory entry, bound to the signed-in session and
 * this install's client. Null until both exist. Dispose the host built from it
 * when the account's `sessionId` or the client changes.
 */
function boundHostPorts(
  deps: { account: Account; control: Control; identity: MobileIdentity; ports: NativeRuntimePorts },
  machine: MobileMachine,
  changed: () => void,
): MobileHostPorts | null {
  const session = deps.account.session()
  if (!session?.clientId) return null
  const { ownerId, sessionId, clientId } = session
  return {
    machine,
    session: { ownerId, sessionId, clientId },
    identity: deps.identity,
    lifecycle: deps.ports.lifecycle,
    socket: deps.ports.socket,
    async issueGrant(request) {
      const result = await deps.control.issueGrant(request)
      if (result.ok) return result.value
      throw grantError(result.code)
    },
    changed,
    now: deps.ports.now,
  }
}

/** Control registration for push, only when this build turns `nativePush` on. */
function pushRegistrar(
  config: NativeConfig,
  account: Account,
  control: Control,
): Pick<PushPorts, 'register' | 'unregister'> {
  if (!config.nativePush) return {}
  return {
    register: async (token: DevicePushToken) => {
      const clientId = account.session()?.clientId
      return clientId ? (await control.registerPush(clientId, token)).ok : false
    },
    unregister: async () => {
      const clientId = account.session()?.clientId
      return clientId ? (await control.unregisterPush(clientId)).ok : true
    },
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
  const control = createControlClient({ ...controlPorts, auth: account })
  const deps = { account, control, identity, ports }
  return {
    config,
    account,
    control,
    identity,
    /** Registers or confirms this install's Control client after sign-in. */
    ensureClient: () =>
      ensureClient({
        control,
        current: () => account.session()?.clientId ?? null,
        save: (clientId) => account.setClientId(clientId),
        label: ports.clientLabel,
      }),
    hostPorts: (machine: MobileMachine, changed: () => void) =>
      boundHostPorts(deps, machine, changed),
    approval: createApprovalGate(ports.localAuth),
    haptic: createHaptics(ports.haptics),
    push: createPushOptIn({ ...ports.push, ...pushRegistrar(config, account, control) }),
    laneActivity: createLaneActivity(ports.liveActivity),
  }
}

export type NativeRuntime = ReturnType<typeof composeNativeRuntime>
