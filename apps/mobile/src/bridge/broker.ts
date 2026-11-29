import {
  DIRECTORY_POLL_MS,
  createRemoteApi,
  type ApprovalPort,
  type PreferenceStorage,
} from '@phosphor/remote-api'
import { base64ToBytes } from '@phosphor/shared/base64'
import type { FrameSocket } from '@phosphor/shared/host-protocol'
import type { HostsSnapshot, PhosphorApi, PhosphorPlatform } from '@phosphor/shared/ipc'
import type { ApprovalRef, DeviceEffect, NativeToRealm } from '@phosphor/shared/mobile-bridge'
import type { NativeRuntime } from '../native/runtime'
import { createBearerControl, type BearerControl } from './bearer-control'
import { createDeviceEffects, type DevicePorts } from './device-effects'
import { createRealmLink, type RealmLink } from './realm-link'
import { createInvokeRouter, type OpsGuard } from './router'
import { phaseOf, transition, type Authority, type BrokerEffect } from './state'
import { createPartition, type Slot } from './partition'
import { EXPO_GLOBAL_TOPICS } from './topics'
import type { RealmEndpoint } from './wire'

export type { OpsGuard } from './router'
export type { RealmEndpoint } from './wire'

export interface BrokerDeps {
  /** Null when `nativeConfig()` found no configuration (STATE.md `unconfigured`). */
  runtime: NativeRuntime | null
  platform: PhosphorPlatform
  /** `openPlatformSocket` (modules/phosphor-socket): no Origin, wss `/v1/stream` only. */
  socket(url: string): Promise<FrameSocket>
  /** Broker-side preference storage; absent keeps preferences in memory. */
  storage?: PreferenceStorage
  device: DevicePorts
  /** APPROVALS' `createExpoApprovals`; `review` answers the realm's `approval.review`. */
  approvals: ApprovalPort & { review?(ref: ApprovalRef): Promise<string> }
  opsGuard: OpsGuard
}

export { REALM_OWNER_KEY } from './partition'
const HAPTIC_MS = 100
/** Capabilities the phone refuses are masked, so the shared UI hides their affordances. */
const MASKED = new Set(['workspaces.write', 'terminal', 'machine.configure'])

export function maskCapabilities(view: HostsSnapshot): HostsSnapshot {
  return Object.fromEntries(
    Object.entries(view).map(([id, host]) => [
      id,
      { ...host, capabilities: host.capabilities.filter((c) => !MASKED.has(c)) },
    ]),
  )
}

function composeRemote(deps: BrokerDeps, runtime: NativeRuntime) {
  const device = createDeviceEffects(deps.device)
  let control!: BearerControl
  const remote = createRemoteApi({
    control: (events) =>
      (control = createBearerControl(runtime, events, () => runtime.lifecycle.active())),
    platform: deps.platform,
    socket: deps.socket,
    identity: runtime.identity,
    hash: (bytes) => runtime.identity.sha256(bytes),
    storage: deps.storage,
    // Additive: the adapter still checks the grant's target; this binds its claims.
    checkGrant: (value, machine) => control.checkGrant(value, machine),
    effects: device.effects,
    notifications: { notify: async () => false, attention: async () => {} },
    approvals: deps.approvals,
    hostView: { project: maskCapabilities },
  })
  return { remote, control, device }
}

type Composed = ReturnType<typeof composeRemote>

function authorityOf(runtime: NativeRuntime | null): Authority {
  const s = runtime?.account.session() ?? null
  return {
    phase: phaseOf(runtime?.account.state() ?? null, s?.clientId ?? null),
    owner: s?.ownerId ?? null,
    session: s?.sessionId ?? null,
    client: s?.clientId ?? null,
    active: runtime?.lifecycle.active() ?? false,
  }
}

/** STATE.md transitions: account and lifecycle changes become fences, documents and refreshes. */
function createAuthorityLoop(deps: BrokerDeps, slot: Slot, composed: Composed | null) {
  const runtime = deps.runtime
  const partition = createPartition(deps.storage, slot, runtime?.identity.sha256, () =>
    authorityOf(runtime),
  )
  let release = () => {}
  const restored = new Promise<void>((resolve) => (release = resolve))
  let current = authorityOf(runtime)
  if (current.phase !== 'restoring') release()
  function refresh() {
    if (!composed || !authorityOf(runtime).active) return
    composed.remote.hosts.wake()
    composed.remote.refresh().then(sync, () => undefined)
  }
  function apply(effect: BrokerEffect, next: Authority) {
    if (effect === 'release-held') release()
    else if (effect === 'fence') partition.fence()
    else if (effect === 'revoke-document') partition.revoke(next.owner)
    else if (effect === 'adopt-owner') partition.adopt(next.owner)
    else if (effect === 'post-lifecycle')
      slot.link?.send({ type: 'lifecycle', state: next.active ? 'foreground' : 'background' })
    else if (effect === 'refresh') refresh()
    // 'reset-adapter': the adapter invalidates itself on the owner change (ControlEvents).
  }
  function sync() {
    const next = authorityOf(runtime)
    const effects = transition(current, next)
    current = next
    for (const effect of effects) apply(effect, next)
  }
  return { sync, refresh, restored: () => restored, fence: partition.fence }
}

/** Device effects the realm asks for by message; haptics are rate-limited. */
function deviceEffect(composed: Composed | null, runtime: NativeRuntime | null) {
  let lastHaptic = 0
  return async (value: DeviceEffect) => {
    if (!composed || !runtime) throw new Error('unavailable')
    if (value.kind === 'haptic') {
      const now = Date.now()
      if (now - lastHaptic >= HAPTIC_MS) runtime.haptic('selection')
      lastHaptic = now
    } else if (value.kind === 'save')
      await composed.device.effects.save(value.name, base64ToBytes(value.bytes))
    else await composed.device.effects.openExternal(value.url)
  }
}

function globalTopics(api: PhosphorApi | undefined) {
  return (enqueue: (topic: string, args: unknown[]) => void) => {
    if (!api) return () => {}
    const offs = EXPO_GLOBAL_TOPICS.map(({ member, topic }) =>
      (api[member] as (listener: (value?: unknown) => void) => () => void)((value) =>
        enqueue(topic, value === undefined ? [] : [value]),
      ),
    )
    return () => offs.forEach((off) => off())
  }
}

/**
 * The Hermes broker (STATE.md): account, Bearer Control, Host grants and sessions stay here;
 * one realm document at a time gets only the admitted channels and topics.
 */
export function createBroker(deps: BrokerDeps) {
  const runtime = deps.runtime
  const composed = runtime ? composeRemote(deps, runtime) : null
  const slot: Slot = { link: null, endpoint: null, epoch: 1 }
  const loop = createAuthorityLoop(deps, slot, composed)
  const offAccount = runtime?.account.subscribe(loop.sync) ?? (() => {})
  const offLifecycle = runtime?.lifecycle.subscribe(loop.sync) ?? (() => {})
  if (runtime?.account.state().status === 'restoring')
    runtime.account.restore().then(loop.sync, () => loop.sync())
  const poll = setInterval(() => {
    const now = authorityOf(runtime)
    if (now.phase === 'registering' || now.phase === 'ready') loop.refresh()
  }, DIRECTORY_POLL_MS)
  const clock = setInterval(() => composed?.remote.hosts.reconcile(), 5000)
  const core = {
    epoch: () => slot.epoch,
    platform: deps.platform,
    invoke: createInvokeRouter({
      phase: () => authorityOf(runtime).phase,
      active: () => authorityOf(runtime).active,
      restored: loop.restored,
      api: () => composed?.remote.api ?? null,
      opsGuard: deps.opsGuard,
      cancelSignIn: () => composed?.control.cancelSignIn(),
      device: composed?.device ?? null,
    }),
    subscribe: globalTopics(composed?.remote.api),
    onSessionPush: (handle: string, listener: (push: unknown) => void) =>
      composed?.remote.api.onSessionPush(handle, listener) ?? (() => {}),
    review: async (ref: ApprovalRef) => (await deps.approvals.review?.(ref)) ?? 'unavailable',
    effect: deviceEffect(composed, runtime),
    adopted: loop.fence,
  }
  return {
    /** One realm document source at a time; the returned function disconnects it. */
    connect(endpoint: RealmEndpoint): () => void {
      slot.link?.dispose()
      const own = createRealmLink(endpoint, core)
      Object.assign(slot, { link: own, endpoint })
      return () => {
        own.dispose()
        if (slot.link === own) Object.assign(slot, { link: null, endpoint: null })
      }
    },
    /** Android Back: the next broker-stamped `back`, or undefined to leave it to Android. */
    backRequest: (): Extract<NativeToRealm, { type: 'back' }> | undefined => slot.link?.back(),
    /** A push or link tap (contract §3.6). `owner` is the owner when the tap was bound. */
    openLink(target: { to: 'home' } | { hostId: string; laneId: string }, owner?: string | null) {
      const now = authorityOf(runtime)
      const link = slot.link
      if (!link || (owner !== undefined && owner !== now.owner) || now.phase !== 'ready')
        return false
      if ('to' in target) link.send({ type: 'route', route: { to: 'home' } })
      else if (composed?.remote.hosts.present(target.hostId))
        link.enqueue('openLane', [{ hostId: target.hostId, laneId: target.laneId }])
      else return false
      return true
    },
    /** The trusted adapter, for trusted native code only (approvals' late-bound ports). */
    remote: () => composed?.remote ?? null,
    dispose() {
      clearInterval(poll)
      clearInterval(clock)
      offAccount()
      offLifecycle()
      slot.link?.dispose()
      Object.assign(slot, { link: null, endpoint: null })
      composed?.remote.dispose()
      composed?.device.clear()
    },
  }
}
export type Broker = ReturnType<typeof createBroker>
