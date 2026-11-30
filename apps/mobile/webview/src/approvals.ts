import type { OpsDenyCode, OpsRunResult } from '@phosphor/shared/host-protocol-ops'
import type { ApprovalRef, ReviewOutcome } from '@phosphor/shared/mobile-bridge'

const NOT_ANSWERED = 'Not answered on this phone.'

/** Undecided outcomes: how a machine confirm is denied, and why a dialog reply rejects. */
const UNDECIDED: Record<Exclude<ReviewOutcome, 'approved' | 'denied'>, [OpsDenyCode, string]> = {
  expired: ['confirm-expired', 'This request expired.'],
  changed: ['confirm-mismatch', 'This request changed. Review it again.'],
  unknown: ['confirm-mismatch', 'Not confirmed. Check the request before retrying.'],
  cancelled: ['forbidden', NOT_ANSWERED],
  busy: ['busy', 'Another approval is open.'],
  'enrollment-required': [
    'unavailable',
    'Enroll a strong biometric in your phone’s Settings, then try again. Nothing was sent.',
  ],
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

/** Dialogs whose every reply is review-only from the phone (decisions: confirm and select). */
const REVIEWED_METHODS = new Set(['confirm', 'select'])
/** Seen dialogs kept per page; the oldest is forgotten first (its reply then stays ordinary). */
const SEEN_DIALOGS = 256

/** A lane stream's dialog request, when `topic`/`args` carry one. */
function shownDialog(topic: string, args: unknown[]): { handle: string; id: string } | null {
  if (!topic.startsWith('pi:event:')) return null
  const [push] = args
  if (!record(push) || push.kind !== 'extension-ui' || !record(push.request)) return null
  const { id, method } = push.request
  if (!text(id) || typeof method !== 'string' || !REVIEWED_METHODS.has(method)) return null
  return { handle: topic.slice('pi:event:'.length), id }
}

/**
 * Approvals leave the page only as a reference the broker reviews natively (biometric only);
 * the page never holds a verdict. Machine confirms (`confirm.approve`/`confirm.deny`) and every
 * reply to a confirm or select dialog this page was shown are intercepted; a Cancel of one
 * settles locally with nothing sent. Every other call (input and editor replies, a dialog the
 * page never saw) stays an ordinary invoke the broker admits or refuses.
 */
export function createApprovals() {
  /** handle → lane, from the lanes this page opened or created. */
  const lanes = new Map<string, { hostId: string; laneId: string }>()
  /** `handle\0dialogId` of the confirm and select dialogs the lane streams showed. */
  const seen = new Set<string>()
  return {
    /** Learn a handle's lane from an `hosts:openLane` / `hosts:createLane` result. */
    adopt(channel: string, value: unknown): void {
      if (channel !== 'hosts:openLane' && channel !== 'hosts:createLane') return
      if (!record(value) || !text(value.sessionId) || !text(value.laneId)) return
      const target = value.target
      if (record(target) && target.kind === 'remote' && text(target.hostId))
        lanes.set(value.sessionId, { hostId: target.hostId, laneId: value.laneId })
    },
    /** Note a confirm or select dialog a lane stream shows (the broker re-emits on reopen). */
    observe(topic: string, args: unknown[]): void {
      const dialog = shownDialog(topic, args)
      if (!dialog) return
      const key = `${dialog.handle}\0${dialog.id}`
      seen.delete(key)
      seen.add(key)
      if (seen.size > SEEN_DIALOGS) seen.delete(seen.values().next().value!)
    },
    /**
     * The review this call becomes; `dismissed` for the page's Cancel of a reviewed dialog,
     * which sends nothing; or null for an ordinary invoke.
     */
    intercept(channel: string, args: unknown[]): ApprovalReview | 'dismissed' | null {
      const [first, second] = args
      if (channel === 'ops:run') {
        if (!record(first) || first.kind !== 'remote' || !text(first.hostId)) return null
        if (!record(second) || (second.op !== 'confirm.approve' && second.op !== 'confirm.deny'))
          return null
        const confirmId = record(second.args) ? second.args.confirmId : undefined
        return text(confirmId) ? machineReview(first.hostId, confirmId) : null
      }
      if (channel !== 'pi:extensionUiResponse' || !text(first)) return null
      if (!record(second) || !text(second.id)) return null
      const lane = lanes.get(first)
      const key = `${first}\0${second.id}`
      if (!lane || !seen.has(key)) return null
      // Cancel, Escape or Back only hides it here: the Host keeps it pending, and its real
      // answer still goes to native review (a native Cancel would reopen it, a loop).
      if (second.cancelled === true) return 'dismissed'
      seen.delete(key)
      return dialogReview(lane.hostId, lane.laneId, second.id)
    },
  }
}
