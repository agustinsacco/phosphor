import type { createHostConnection } from '@phosphor/host-client/connection'
import type { RemoteLanes } from '@phosphor/host-client/remote-lanes'
import type { ReviewOutcome } from '@phosphor/shared/mobile-bridge'
import type { ApprovalResult } from '../approval'

export type HostConnection = ReturnType<typeof createHostConnection>

/** What the realm learns from a review (bridge contract). Only trusted code sends the verdict. */
export type { ReviewOutcome }

/**
 * Why a review ended `changed`, for device diagnostics only: codes, never request text or ids.
 * `pin-lost:*` names the first pinned fact that moved before the send.
 */
export type ChangedReason =
  | 'dialog-gone'
  | 'record-mismatch'
  | 'choice-missing'
  | 'pin-lost:authority'
  | 'pin-lost:connection'
  | 'pin-lost:dialog'
  | 'pin-lost:fence'
  | 'pin-lost:controller'
  | 'record-changed'
  | 'receipt-not-sent'
  | 'receipt-rejected'
  | 'settled-otherwise'
  | 'error'

/** The broker's authority when a review opens; any change before the send cancels it. */
export interface ReviewAuthority {
  owner: string
  client: string
  document: string
  epoch: number
}

/**
 * `tone` is presentation only (how the sheet draws it, which outcome it reports): every choice
 * needs the biometric, since no label proves what an answer does.
 */
export interface ReviewChoice {
  label: string
  tone: 'approve' | 'deny' | 'option'
}
/** Cancel is always offered besides `choices`. */
export interface ReviewSheet {
  title: string
  message: string
  choices: readonly ReviewChoice[]
}
/** The index of the chosen `choices` entry, or a cancel or dismissal. */
export type ReviewAnswer = number | 'cancel'

/** A native sheet the realm can neither draw nor answer (`ReviewModal`). */
export interface ReviewUi {
  ask(sheet: ReviewSheet): Promise<ReviewAnswer>
  /** Close the open sheet as a cancel: the review it belonged to stopped. */
  dismiss?(): void
  /** Explain the refusal above any realm overlay that reopens after review. */
  enrollmentRequired?(): void
}

export interface ExpoApprovalDeps {
  /** The broker's own verified Host session, as R/hosts holds it now. */
  connection(hostId: string): HostConnection | undefined
  /** The broker's lane projection: R's window-1 lanes. */
  lanes(): Pick<RemoteLanes, 'pendingDialog' | 'handleDialog' | 'respond'>
  /** Biometric only (`createApprovalGate` over `platformLocalAuth`). */
  gate: { confirm(action: string): Promise<ApprovalResult> }
  ui: ReviewUi
  /** Null when no review may open: signed out, not ready, background or no document. */
  authority(): ReviewAuthority | null
  now(): number
  /** A decision the Host confirmed, while the review's authority still holds. */
  decided?(): void
  /** Why a review ended `changed` (logged by the app, never sent to the realm). */
  diagnose?(reason: ChangedReason): void
  /** The realm removed this still-pending dialog when it asked; show it to it again. */
  reopen?(handle: string, request: unknown): void
}

/** One open review: its pin, and a stop that wins every race once cancelled or expired. */
export class ReviewSession {
  private stopped?: 'cancelled' | 'expired'
  private wake: Array<(outcome: 'cancelled' | 'expired') => void> = []
  private timer?: ReturnType<typeof setTimeout>
  /** Native surfaces still up (sheet, biometric); the review slot waits for them. */
  private surfaces: Promise<unknown>[] = []
  constructor(
    readonly deps: ExpoApprovalDeps,
    readonly pin: ReviewAuthority,
  ) {}

  stop(outcome: 'cancelled' | 'expired') {
    if (this.stopped) return
    this.stopped = outcome
    clearTimeout(this.timer)
    for (const wake of this.wake.splice(0)) wake(outcome)
    // After the wake, so the stop wins the race against the sheet's own cancel.
    this.deps.ui.dismiss?.()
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
    this.surfaces.push(work.catch(() => {}))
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
  /** Settles once every native surface this review opened is gone. */
  async settled() {
    await Promise.allSettled(this.surfaces)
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

/**
 * Sheet, then the biometric for every choice, each raced against the stop. Only Cancel, which
 * sends nothing, skips it.
 */
export async function askAndConfirm(
  session: ReviewSession,
  sheet: ReviewSheet,
): Promise<{ choice: ReviewChoice } | ReviewOutcome> {
  const answer = await session.race(session.deps.ui.ask(sheet))
  if (answer === 'cancel') return 'cancelled'
  if (answer === 'cancelled' || answer === 'expired') return answer
  const choice = sheet.choices[answer]
  if (!choice) return changed(session.deps, 'choice-missing')
  const result = await session.race(session.deps.gate.confirm(sheet.title))
  if (result === 'approved') return { choice }
  if (result === 'enrollment-required' && session.current()) session.deps.ui.enrollmentRequired?.()
  if (
    result === 'busy' ||
    result === 'enrollment-required' ||
    result === 'unavailable' ||
    result === 'expired'
  )
    return result
  return 'cancelled'
}

/** A `changed` outcome, its reason reported to the app's diagnostics. */
export function changed(deps: Pick<ExpoApprovalDeps, 'diagnose'>, reason: ChangedReason) {
  deps.diagnose?.(reason)
  return 'changed' as const
}

/** After a stop or a lost pin: report expiry if the deadline passed, otherwise a change. */
export function lostPin(
  session: ReviewSession,
  deadline: number | null,
  reason: ChangedReason,
): ReviewOutcome {
  if (session.outcome) return session.outcome
  if (deadline !== null && session.deps.now() >= deadline) return 'expired'
  return changed(session.deps, reason)
}

export function oneLine(text: string, chars = 80): string {
  return text.replace(/\s+/g, ' ').trim().slice(0, chars)
}
