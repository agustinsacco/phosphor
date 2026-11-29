import type { OpsDenyCode, OpsRunResult } from '@phosphor/shared/host-protocol-ops'
import type { ApprovalRef } from '@phosphor/shared/mobile-bridge'

/** The broker's answer to `approval.review` (contract §4.1). */
export type ReviewOutcome =
  'approved' | 'denied' | 'cancelled' | 'expired' | 'changed' | 'busy' | 'unavailable'

export const NOT_ANSWERED = 'Not answered on this phone.'

/** Undecided outcomes: how a machine confirm is denied, and why a dialog reply rejects. */
const UNDECIDED: Record<Exclude<ReviewOutcome, 'approved' | 'denied'>, [OpsDenyCode, string]> = {
  expired: ['confirm-expired', 'This request expired.'],
  changed: ['confirm-mismatch', 'This request changed. Review it again.'],
  cancelled: ['forbidden', NOT_ANSWERED],
  busy: ['busy', 'Another approval is open.'],
  unavailable: ['unavailable', "Approvals aren't available on this phone right now."],
}
const undecided = (outcome: unknown) =>
  UNDECIDED[outcome as keyof typeof UNDECIDED] ?? UNDECIDED.unavailable

export interface ApprovalReview {
  ref: ApprovalRef
  /** The caller's own result shape for the broker's outcome; throws to reject. */
  answer(outcome: unknown): unknown
}

const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null
const text = (value: unknown): value is string => typeof value === 'string' && value.length > 0

function machineReview(hostId: string, confirmId: string): ApprovalReview {
  return {
    ref: { hostId, confirmId },
    answer(outcome): OpsRunResult {
      if (outcome === 'approved')
        return { status: 'ok', text: 'Approved on this phone.', applies: 'now' }
      if (outcome === 'denied')
        return { status: 'denied', code: 'confirm-denied', text: 'Denied on this phone.' }
      const [code, reason] = undecided(outcome)
      return { status: 'denied', code, text: reason }
    },
  }
}

function dialogReview(hostId: string, laneId: string, dialogId: string): ApprovalReview {
  return {
    ref: { hostId, laneId, dialogId },
    answer(outcome) {
      if (outcome === 'approved' || outcome === 'denied') return undefined
      throw new Error(undecided(outcome)[1])
    },
  }
}

/**
 * Approvals leave the page only as a reference the broker reviews natively (biometric only);
 * the page never holds a verdict. Machine confirms (`confirm.approve`/`confirm.deny`) and a
 * dialog's confirming reply are intercepted; every other call stays an ordinary invoke.
 */
export function createApprovals() {
  /** handle → lane, from the lanes this page opened or created. */
  const lanes = new Map<string, { hostId: string; laneId: string }>()
  return {
    /** Learn a handle's lane from an `hosts:openLane` / `hosts:createLane` result. */
    adopt(channel: string, value: unknown): void {
      if (channel !== 'hosts:openLane' && channel !== 'hosts:createLane') return
      if (!record(value) || !text(value.sessionId) || !text(value.laneId)) return
      const target = value.target
      if (record(target) && target.kind === 'remote' && text(target.hostId))
        lanes.set(value.sessionId, { hostId: target.hostId, laneId: value.laneId })
    },
    /** The review for this call, `'refused'` for a dialog on an unknown handle, else null. */
    intercept(channel: string, args: unknown[]): ApprovalReview | 'refused' | null {
      const [first, second] = args
      if (channel === 'ops:run') {
        if (!record(first) || first.kind !== 'remote' || !text(first.hostId)) return null
        if (!record(second) || (second.op !== 'confirm.approve' && second.op !== 'confirm.deny'))
          return null
        const confirmId = record(second.args) ? second.args.confirmId : undefined
        return text(confirmId) ? machineReview(first.hostId, confirmId) : null
      }
      if (channel !== 'pi:extensionUiResponse') return null
      if (!record(second) || typeof second.confirmed !== 'boolean' || !text(second.id)) return null
      const lane = text(first) ? lanes.get(first) : undefined
      return lane ? dialogReview(lane.hostId, lane.laneId, second.id) : 'refused'
    },
  }
}
