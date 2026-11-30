import type { ApprovalPort } from '@phosphor/remote-api'
import type { ApprovalRef } from '@phosphor/shared/mobile-bridge'
import { reviewedDialog, reviewLaneDialog } from './dialogs'
import { reviewMachineConfirm } from './machine'
import { ReviewSession, changed, type ExpoApprovalDeps, type ReviewOutcome } from './session'

export type { ExpoApprovalDeps, ReviewOutcome, ReviewAuthority, ReviewUi } from './session'

/** Every realm route to a decision ends here: only the native review sends one. */
export const REVIEW_ONLY = 'Approvals are answered on this phone’s review screen.'
export const NOT_PENDING = 'This request is no longer pending.'

/**
 * The Expo `ApprovalPort` and the trusted reviewer behind `approval.review{ref}`. As the
 * port, it refuses `confirm.*` ops and any reply, cancellation included, to a confirm or
 * select (a realm cancel would deny a Host-bound ask), and has no Brain route, so R refuses
 * Brain answers. `review` re-reads the Host's state itself and returns only the outcome. One
 * review at a time, and the slot stays taken until its native sheet and prompt are gone.
 */
export function createExpoApprovals(deps: ExpoApprovalDeps) {
  let open: ReviewSession | undefined
  const port: ApprovalPort = {
    async ops() {
      return { status: 'denied', code: 'forbidden', text: REVIEW_ONLY }
    },
    async dialog(handle, response) {
      const lanes = deps.lanes()
      // Unknown dialogs can't be classified: refuse rather than guess.
      const dialog = lanes.handleDialog(1, handle, response.id)
      if (!dialog) throw new Error(NOT_PENDING)
      if (reviewedDialog(dialog.request) || 'confirmed' in response) {
        // The realm dropped the dialog when it answered; it is still pending on the Host.
        deps.reopen?.(handle, dialog.request)
        throw new Error(REVIEW_ONLY)
      }
      await lanes.respond(1, handle, response)
    },
  }
  async function run(session: ReviewSession, ref: ApprovalRef): Promise<ReviewOutcome> {
    try {
      return 'confirmId' in ref
        ? await reviewMachineConfirm(session, ref)
        : await reviewLaneDialog(session, ref)
    } catch {
      return changed(deps, 'error')
    }
  }
  return {
    ...port,
    review(ref: ApprovalRef): Promise<ReviewOutcome> {
      if (open) return Promise.resolve('busy')
      const pin = deps.authority()
      if (!pin) return Promise.resolve('unavailable')
      const session = (open = new ReviewSession(deps, pin))
      const outcome = run(session, ref)
      // Neither promise rejects: `run` catches, `settled` waits with allSettled.
      void outcome.then(async () => {
        await session.settled()
        session.dispose()
        if (open === session) open = undefined
      })
      return outcome
    },
    /** Background, owner or document change, sign-out: the open review sends nothing. */
    cancelAll() {
      open?.stop('cancelled')
    },
  }
}
export type ExpoApprovals = ReturnType<typeof createExpoApprovals>
