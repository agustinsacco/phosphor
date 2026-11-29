import { opsRun } from '@phosphor/host-client/ops'
import type { ApprovalPort } from '@phosphor/remote-api'
import type { ApprovalRef } from '@phosphor/shared/mobile-bridge'
import type { ExpoApprovalDeps, ReviewOutcome } from './session'

export type { ExpoApprovalDeps, ReviewOutcome, ReviewAuthority, ReviewUi } from './session'

export const REVIEW_ONLY = 'Approvals are answered on this phone’s review screen.'

/** Seam only: forwards as R does with no approval port, the route a realm has today. */
export function createExpoApprovals(deps: ExpoApprovalDeps) {
  const port: ApprovalPort = {
    ops: (target, request) =>
      target.kind === 'remote'
        ? opsRun(deps.connection(target.hostId)!, request, { write: true })
        : Promise.reject(new Error('unavailable')),
    dialog: (handle, response) => deps.lanes().respond(1, handle, response),
  }
  return {
    ...port,
    review: async (_ref: ApprovalRef): Promise<ReviewOutcome> => 'unavailable',
    cancelAll() {},
  }
}
