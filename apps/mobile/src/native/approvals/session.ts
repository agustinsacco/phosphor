import type { createHostConnection } from '@phosphor/host-client/connection'
import type { RemoteLanes } from '@phosphor/host-client/remote-lanes'
import type { ApprovalResult } from '../approval'

export type HostConnection = ReturnType<typeof createHostConnection>

/** What the realm learns from a review. Only trusted code ever sends the verdict. */
export type ReviewOutcome =
  'approved' | 'denied' | 'cancelled' | 'expired' | 'changed' | 'busy' | 'unavailable'

/** The broker's authority when a review opens; any change before the send cancels it. */
export interface ReviewAuthority {
  owner: string
  client: string
  document: string
  epoch: number
}

export interface ReviewSheet {
  title: string
  message: string
  /** False shows Deny and Cancel only. */
  approvable: boolean
}
export type ReviewAnswer = 'approve' | 'deny' | 'cancel'

/** A native system sheet (`Alert.alert`). The realm can neither draw nor answer it. */
export interface ReviewUi {
  ask(sheet: ReviewSheet): Promise<ReviewAnswer>
}

export interface ExpoApprovalDeps {
  /** The broker's own verified Host session, as R/hosts holds it now. */
  connection(hostId: string): HostConnection | undefined
  /** The broker's lane projection: R's window-1 lanes. */
  lanes(): Pick<RemoteLanes, 'list' | 'pendingDialog' | 'respond'>
  /** Biometric only (`createApprovalGate` over `platformLocalAuth`). */
  gate: { confirm(action: string): Promise<ApprovalResult> }
  ui: ReviewUi
  /** Null when no review may open: signed out, not ready, background or no document. */
  authority(): ReviewAuthority | null
  now(): number
  /** A decision the Host confirmed. */
  decided?(): void
  /** The realm removed this dialog when it asked; show it again after a cancelled review. */
  reopen?(handle: string, request: unknown): void
}
