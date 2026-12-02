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
import {
  createRealmLink,
  NOT_SENT,
  type CallPin,
  type LinkCore,
  type ShareSheetFence,
} from './realm-link'
import type { OpsGuard } from './ops-guard'
import { createInvokeRouter } from './router'
import { phaseOf, transition, type Authority, type BrokerEffect } from './state'
import { memoryOwnerMarker, type OwnerMarker } from './owner-marker'
import { createPartition, type Slot } from './partition'
import { createSuspension } from './suspend'
import { createTaps, type LinkTarget } from './taps'
import { EXPO_GLOBAL_TOPICS, laneTopic } from './topics'
import type { RealmEndpoint } from './wire'

export type { OpsGuard } from './ops-guard'
export type { RealmEndpoint } from './wire'

export interface BrokerDeps {
  /** Null when `nativeConfig()` found no configuration (STATE.md `unconfigured`). */
  runtime: NativeRuntime | null
  platform: PhosphorPlatform
  /** `openPlatformSocket` (modules/phosphor-socket): no Origin, wss `/v1/stream` only. */
  socket(url: string): Promise<FrameSocket>
  /** Broker-side preference storage; absent keeps preferences in memory. */
  storage?: PreferenceStorage
  /** The page-storage owner marker's durable file; absent clears page storage every launch. */
  ownerMarker?: OwnerMarker
  device: DevicePorts
  /**
   * APPROVALS' `createExpoApprovals`: `review` answers the realm's `approval.review` and reads
   * `broker.authority()` as its pin; `cancelAll` runs on every fence.
   */
  approvals: ApprovalPort & { review?(ref: ApprovalRef): Promise<string>; cancelAll?(): void }
  opsGuard: OpsGuard
  /** Wall clock for the background grace; defaults to `Date.now`. */
  now?: () => number
}

export { REALM_NO_OWNER } from './partition'
export { SUSPEND_GRACE_MS } from './suspend'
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

/** The admitted document a device effect is pinned to; null while none is. */
function livePin(slot: Slot) {
  const link = slot.link
  const document = link?.document()
  return link && document ? { link, document, epoch: slot.epoch } : null
}

function composeRemote(deps: BrokerDeps, runtime: NativeRuntime, slot: Slot) {
  const device = createDeviceEffects(deps.device, () => livePin(slot))
  const active = () => runtime.lifecycle.active()
  let control!: BearerControl
  const remote = createRemoteApi({
    control: (events) => (control = createBearerControl(runtime, events, active)),
    platform: deps.platform,
    // No dial in the background, even one whose grant was already in flight.
    socket: (url) => (active() ? deps.socket(url) : Promise.reject(new Error('offline'))),
    identity: runtime.identity,
    hash: (bytes) => runtime.identity.sha256(bytes),
    storage: deps.storage,
    // Additive: the adapter still checks the grant's target; this binds its claims.
    checkGrant: (value, machine) => control.checkGrant(value, machine),
    effects: device.effects,
    notifications: { notify: async () => false, attention: async () => {} },
    approvals: deps.approvals,
    hostView: { project: maskCapabilities },
    onInvalidate: () => slot.link?.invalidated(),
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
const signedIn = (a: Authority) => a.phase === 'registering' || a.phase === 'ready'

/** Only a same-authority lifecycle edge preserves a local share sheet already in progress. */
function shareSheetFence(prev: Authority, next: Authority): ShareSheetFence {
  if (prev.owner !== next.owner) return 'drop'
  return prev.active !== next.active &&
    prev.session === next.session &&
    prev.client === next.client &&
    prev.phase === next.phase
    ? 'keep'
    : 'settle'
}

/** STATE.md transitions: account and lifecycle changes become fences, documents and refreshes. */
function createAuthorityLoop(deps: BrokerDeps, slot: Slot, composed: Composed | null) {
  const runtime = deps.runtime
  const authority = () => authorityOf(runtime)
  const marker = deps.ownerMarker ?? memoryOwnerMarker()
  const partition = createPartition(marker, slot, runtime?.identity.sha256, authority)
  const taps = createTaps(slot, authority, () => composed?.remote.hosts ?? null)
  let release = () => {}
  const restored = new Promise<void>((resolve) => (release = resolve))
  let current = authority()
  const readDirectory = () => {
    if (composed && authority().active) composed.remote.refresh().then(sync, () => undefined)
  }
  const suspension = createSuspension({
    now: deps.now ?? Date.now,
    suspend: () => composed?.remote.hosts.suspend(),
    wake: () => composed?.remote.hosts.wake(),
    readDirectory,
  })
  function apply(effect: BrokerEffect, prev: Authority, next: Authority) {
    if (effect === 'release-held') {
      release()
      partition.settle()
    } else if (effect === 'fence') {
      partition.fence(shareSheetFence(prev, next))
      deps.approvals.cancelAll?.()
    } else if (effect === 'revoke-document') {
      taps.drop()
      partition.revoke()
    } else if (effect === 'adopt-owner') partition.settle()
    else if (effect === 'post-lifecycle')
      slot.link?.send({ type: 'lifecycle', state: next.active ? 'foreground' : 'background' })
    // A resume of a signed-in broker is the suspension's to decide.
    else if (effect === 'refresh' && (prev.active || !signedIn(prev))) readDirectory()
    // 'reset-adapter': the adapter invalidates itself on the owner change (ControlEvents).
  }
  function sync() {
    const prev = current
    const next = (current = authority())
    if (prev.active && !next.active) suspension.background()
    for (const effect of transition(prev, next)) apply(effect, prev, next)
    if (!prev.active && next.active) {
      suspension.foreground()
      partition.retry()
    }
    taps.deliver()
  }
  if (current.phase !== 'restoring') {
    release()
    partition.settle()
  }
  return {
    sync,
    readDirectory,
    restored: () => restored,
    partition,
    taps,
    dispose: suspension.dispose,
  }
}

/** Device effects the realm asks for by message; haptics are rate-limited. */
function deviceEffect(composed: Composed | null, runtime: NativeRuntime | null, slot: Slot) {
  let lastHaptic = 0
  return async (value: DeviceEffect, pin: CallPin) => {
    if (!composed || !runtime || !pin.live()) throw new Error('unavailable')
    if (value.kind === 'haptic') {
      const now = Date.now()
      if (now - lastHaptic >= HAPTIC_MS) runtime.haptic('selection')
      lastHaptic = now
    } else if (value.kind === 'save') {
      const epoch = slot.epoch
      const canPresent = () => pin.live() && epoch === slot.epoch && runtime.lifecycle.active()
      if (!canPresent()) throw new Error(NOT_SENT)
      await composed.device.share(value.name, value.mime, base64ToBytes(value.bytes), canPresent)
    } else await composed.device.effects.openExternal(value.url)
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

/** The pin a trusted review holds: null whenever no review may open. */
function reviewAuthority(runtime: NativeRuntime | null, slot: Slot, admitting: () => boolean) {
  const a = authorityOf(runtime)
  const document = slot.link?.document() ?? null
  if (a.phase !== 'ready' || !a.active || !a.owner || !a.client || !document || !admitting())
    return null
  return { owner: a.owner, client: a.client, document, epoch: slot.epoch }
}

function linkCore(
  deps: BrokerDeps,
  slot: Slot,
  composed: Composed | null,
  loop: ReturnType<typeof createAuthorityLoop>,
): LinkCore {
  const runtime = deps.runtime
  return {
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
    onSessionPush: (handle, listener) =>
      composed?.remote.api.onSessionPush(handle, listener) ?? (() => {}),
    async review(ref, pin) {
      const review = deps.approvals.review
      if (!review || !reviewAuthority(runtime, slot, loop.partition.admitting)) return 'unavailable'
      const outcome = await review(ref)
      return pin.live() ? outcome : 'cancelled'
    },
    effect: deviceEffect(composed, runtime, slot),
    adopted: () => {
      loop.partition.fence()
      deps.approvals.cancelAll?.()
    },
    admitting: loop.partition.admitting,
    opened: () => void loop.taps.deliver(),
  }
}

/**
 * The Hermes broker (STATE.md): account, Bearer Control, Host grants and sessions stay here;
 * one realm document at a time gets only the admitted channels and topics.
 */
export function createBroker(deps: BrokerDeps) {
  const runtime = deps.runtime
  const slot: Slot = { link: null, endpoint: null, epoch: 1 }
  const composed = runtime ? composeRemote(deps, runtime, slot) : null
  const loop = createAuthorityLoop(deps, slot, composed)
  const offAccount = runtime?.account.subscribe(loop.sync) ?? (() => {})
  const offLifecycle = runtime?.lifecycle.subscribe(loop.sync) ?? (() => {})
  const offHosts = composed?.remote.api.onHostsChanged(() => void loop.taps.deliver()) ?? (() => {})
  if (runtime?.account.state().status === 'restoring')
    runtime.account.restore().then(loop.sync, () => loop.sync())
  const poll = setInterval(() => {
    if (signedIn(authorityOf(runtime))) loop.readDirectory()
  }, DIRECTORY_POLL_MS)
  // Inactive: the pool is idle in its grace or suspended; nothing reconciles or dials.
  const clock = setInterval(() => {
    if (authorityOf(runtime).active) composed?.remote.hosts.reconcile()
  }, 5000)
  const core = linkCore(deps, slot, composed, loop)
  return {
    /** One realm document source at a time; the returned function disconnects it. */
    connect(endpoint: RealmEndpoint): () => void {
      // A review belongs to the document it opened for: a new endpoint or none ends it.
      deps.approvals.cancelAll?.()
      slot.link?.dispose()
      const own = createRealmLink(endpoint, core)
      Object.assign(slot, { link: own, endpoint })
      loop.partition.retry()
      return () => {
        own.dispose()
        if (slot.link !== own) return
        Object.assign(slot, { link: null, endpoint: null })
        deps.approvals.cancelAll?.()
      }
    },
    /**
     * The trusted reviewer refused a realm reply to a still-pending dialog the page dropped
     * when it answered: show it to the current document again (APPROVALS `reopen`).
     */
    reopenDialog(handle: string, request: unknown) {
      slot.link?.enqueue(laneTopic(handle), [{ kind: 'extension-ui', request }])
    },
    /** Android Back: the next broker-stamped `back`, or undefined to leave it to Android. */
    backRequest: (): Extract<NativeToRealm, { type: 'back' }> | undefined => slot.link?.back(),
    /**
     * A push or link tap (contract §3.6), bound to the owner it was issued for. False when it
     * was neither delivered nor kept for the next admitted document.
     */
    openLink: (target: LinkTarget, owner: string) => loop.taps.open(target, owner),
    /** The trusted reviewer's pin (APPROVALS `ReviewAuthority`); null when none may open. */
    authority: () => reviewAuthority(runtime, slot, loop.partition.admitting),
    /** The trusted adapter, for trusted native code only (approvals' late-bound ports). */
    remote: () => composed?.remote ?? null,
    dispose() {
      clearInterval(poll)
      clearInterval(clock)
      loop.dispose()
      offAccount()
      offLifecycle()
      offHosts()
      slot.link?.dispose()
      Object.assign(slot, { link: null, endpoint: null })
      composed?.remote.dispose()
      composed?.device.clear()
    },
  }
}
export type Broker = ReturnType<typeof createBroker>
