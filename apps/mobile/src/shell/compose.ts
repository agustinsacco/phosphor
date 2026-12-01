import type { PreferenceStorage } from '@phosphor/remote-api'
import type { FrameSocket } from '@phosphor/shared/host-protocol'
import type { PhosphorPlatform } from '@phosphor/shared/ipc'
import { createBroker, type Broker } from '../bridge/broker'
import type { DevicePorts } from '../bridge/device-effects'
import { createOpsGuard } from '../bridge/ops-guard'
import type { OwnerMarker } from '../bridge/owner-marker'
import type { LinkTarget } from '../bridge/taps'
import { NOT_PENDING, createExpoApprovals } from '../native/approvals/review'
import type { ReviewUi } from '../native/approvals/session'
import { parseNativeLink } from '../native/deep-links'
import type { NativeRuntime } from '../native/runtime'

/** The platform half of the web shell: what Expo's native modules supply in the app. */
export interface WebShellPorts {
  platform: PhosphorPlatform
  /** `openPlatformSocket` (modules/phosphor-socket). */
  socket(url: string): Promise<FrameSocket>
  /** `createBrokerStorage` over the app's document directory. */
  storage?: PreferenceStorage
  /** `createOwnerMarker` over its own file in the app's document directory. */
  ownerMarker?: OwnerMarker
  device: DevicePorts
  /** The native review sheet (`createReviewSheets().ui`, drawn by `ReviewModal`). */
  ui: ReviewUi
  now?: () => number
}

/** No configuration, so no account: nothing is ever approved. */
const NO_BIOMETRIC = { confirm: async () => 'unavailable' as const }

/**
 * The web shell's trusted side: the native runtime, APPROVALS' reviewer as the adapter's
 * `ApprovalPort` and the realm's `approval.review` answer, the ops guard, then the broker. The
 * reviewer's pin is the broker's own `authority()` (owner, client, document, epoch), and the
 * broker cancels its open review on every fence and endpoint change.
 */
export function composeWebShell(runtime: NativeRuntime | null, ports: WebShellPorts): Broker {
  // Late-bound: the reviewer reads the broker it is composed into, never during construction.
  const remote = () => broker.remote()
  const approvals = createExpoApprovals({
    connection: (hostId) => remote()?.hosts.connection(hostId),
    lanes() {
      const adapter = remote()
      if (!adapter) throw new Error(NOT_PENDING)
      return adapter.lanes
    },
    gate: runtime?.approval ?? NO_BIOMETRIC,
    ui: ports.ui,
    authority: () => broker.authority(),
    now: ports.now ?? Date.now,
    reopen: (handle, request) => broker.reopenDialog(handle, request),
    // A code only (no request text or ids), so a device log tells the `changed` paths apart.
    diagnose: (reason) => console.warn(`Phosphor approval review changed: ${reason}`),
  })
  const broker: Broker = createBroker({
    runtime,
    platform: ports.platform,
    socket: ports.socket,
    storage: ports.storage,
    ownerMarker: ports.ownerMarker,
    device: ports.device,
    approvals,
    opsGuard: createOpsGuard(),
    now: ports.now,
  })
  return broker
}

/** A `phosphor://` link as a broker tap; the auth callback and anything else open nothing. */
export function linkTarget(url: string): LinkTarget | null {
  const link = parseNativeLink(url)
  if (link?.kind === 'home') return { to: 'home' }
  if (link?.kind === 'lane') return { hostId: link.hostId, laneId: link.laneId }
  return null
}
