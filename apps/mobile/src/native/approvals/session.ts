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

/** One open review: its pin, and a stop that wins every race once cancelled or expired. */
export class ReviewSession {
  private stopped?: 'cancelled' | 'expired'
  private wake: Array<(outcome: 'cancelled' | 'expired') => void> = []
  private timer?: ReturnType<typeof setTimeout>
  constructor(
    readonly deps: ExpoApprovalDeps,
    readonly pin: ReviewAuthority,
  ) {}

  stop(outcome: 'cancelled' | 'expired') {
    if (this.stopped) return
    this.stopped = outcome
    clearTimeout(this.timer)
    for (const wake of this.wake.splice(0)) wake(outcome)
  }
  /** Expire the review at the Host's absolute deadline, also while the sheet is open. */
  expireAt(deadline: number | null) {
    if (deadline === null) return
    this.timer = setTimeout(
      () => this.stop('expired'),
      Math.min(2 ** 31 - 1, Math.max(0, deadline - this.deps.now())),
    )
  }
  /** Settles first with the stop, if any; the late value is ignored. */
  race<T>(work: Promise<T>): Promise<T | 'cancelled' | 'expired'> {
    if (this.stopped) return Promise.resolve(this.stopped)
    return Promise.race([work, new Promise<'cancelled' | 'expired'>((r) => this.wake.push(r))])
  }
  get outcome() {
    return this.stopped
  }
  /** The broker's authority is unchanged, and nothing stopped the review. */
  current(): boolean {
    const now = this.deps.authority()
    return (
      !this.stopped &&
      !!now &&
      now.owner === this.pin.owner &&
      now.client === this.pin.client &&
      now.document === this.pin.document &&
      now.epoch === this.pin.epoch
    )
  }
  dispose() {
    clearTimeout(this.timer)
    this.wake.length = 0
  }
}

/** A ready connection that may decide: the same object and incarnation that was reviewed. */
export function decidable(
  deps: Pick<ExpoApprovalDeps, 'connection'>,
  hostId: string,
  c: HostConnection,
  generation: number,
): boolean {
  const view = c.snapshot()
  return (
    deps.connection(hostId) === c &&
    c.incarnation().generation === generation &&
    view.state === 'ready' &&
    view.capabilities.includes('sessions.read') &&
    view.capabilities.includes('sessions.control')
  )
}

/** Sheet, then biometric for Approve only (Deny needs none), each raced against the stop. */
export async function askAndConfirm(
  session: ReviewSession,
  sheet: ReviewSheet,
): Promise<'approve' | 'deny' | ReviewOutcome> {
  const answer = await session.race(session.deps.ui.ask(sheet))
  if (answer === 'cancel') return 'cancelled'
  if (answer === 'cancelled' || answer === 'expired') return answer
  if (answer === 'deny') return 'deny'
  if (!sheet.approvable) return 'changed'
  const result = await session.race(session.deps.gate.confirm(sheet.title))
  if (result === 'approved') return 'approve'
  if (result === 'busy' || result === 'unavailable' || result === 'expired') return result
  return 'cancelled'
}

/** After a stop or a lost pin: report expiry if the deadline passed, otherwise a change. */
export function lostPin(session: ReviewSession, deadline: number | null): ReviewOutcome {
  if (session.outcome) return session.outcome
  return deadline !== null && session.deps.now() >= deadline ? 'expired' : 'changed'
}

export function oneLine(text: string, chars = 80): string {
  return text.replace(/\s+/g, ' ').trim().slice(0, chars)
}
