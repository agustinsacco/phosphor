import type { ApprovalPort } from '@phosphor/remote-api'
import type { ApprovalRef } from '@phosphor/shared/mobile-bridge'
import { reviewedDialog, reviewLaneDialog } from './dialogs'
import { reviewMachineConfirm } from './machine'
import { ReviewSession, type ExpoApprovalDeps, type ReviewOutcome } from './session'

export type { ExpoApprovalDeps, ReviewOutcome, ReviewAuthority, ReviewUi } from './session'

/** Every realm route to a decision ends here: only the native review sends one. */
export const REVIEW_ONLY = 'Approvals are answered on this phone’s review screen.'

/**
 * The Expo `ApprovalPort` and the trusted reviewer behind `approval.review{ref}`. As the
 * port, it refuses what would approve (`confirm.*` ops, confirmed or permission-select dialog
 * replies) and has no Brain route, so R refuses Brain answers. `review` re-reads the Host's
 * state itself and returns only the outcome. One review at a time; `cancelAll` ends it.
 */
export function createExpoApprovals(deps: ExpoApprovalDeps) {
  let open: ReviewSession | undefined
  const port: ApprovalPort = {
    async ops() {
      return { status: 'denied', code: 'forbidden', text: REVIEW_ONLY }
    },
    async dialog(handle, response) {
      const lanes = deps.lanes()
      if ('confirmed' in response) throw new Error(REVIEW_ONLY)
      if (!('cancelled' in response)) {
        const lane = lanes.list(1).find((info) => info.sessionId === handle)
        const hostId = lane?.target?.kind === 'remote' ? lane.target.hostId : undefined
        const dialog =
          hostId && lane?.laneId
            ? lanes.pendingDialog(1, hostId, lane.laneId, response.id)
            : undefined
        // Unknown dialogs can't be classified: refuse rather than guess.
        if (!dialog) throw new Error('This request is no longer pending.')
        if (reviewedDialog(dialog.request)) throw new Error(REVIEW_ONLY)
      }
      await lanes.respond(1, handle, response)
    },
  }
  return {
    ...port,
    async review(ref: ApprovalRef): Promise<ReviewOutcome> {
      if (open) return 'busy'
      const pin = deps.authority()
      if (!pin) return 'unavailable'
      const session = (open = new ReviewSession(deps, pin))
      try {
        return 'confirmId' in ref
          ? await reviewMachineConfirm(session, ref)
          : await reviewLaneDialog(session, ref)
      } catch {
        return 'changed'
      } finally {
        session.dispose()
        if (open === session) open = undefined
      }
    },
    /** Background, owner or document change, sign-out: the open review sends nothing. */
    cancelAll() {
      open?.stop('cancelled')
    },
  }
}
export type ExpoApprovals = ReturnType<typeof createExpoApprovals>
