import { approvalOptions } from '@phosphor/shared/command-approval'
import { CONFIRM_TITLE_PREFIX, type ConfirmInfo } from '@phosphor/shared/ops'
import type { ExtensionUIRequest } from '@phosphor/shared/rpc'
import { machineApprovals } from './machine'
import {
  askAndConfirm,
  decidable,
  lostPin,
  oneLine,
  type ExpoApprovalDeps,
  type ReviewOutcome,
  type ReviewSession,
} from './session'

type Confirm = Extract<ExtensionUIRequest, { method: 'confirm' }>
type Select = Extract<ExtensionUIRequest, { method: 'select' }>

/** A Host op confirmation shown as a lane dialog: the Host binds its title, message and id. */
export function isBoundDialog(request: ExtensionUIRequest): request is Confirm {
  return (
    request.method === 'confirm' &&
    typeof request.title === 'string' &&
    request.title.startsWith(CONFIRM_TITLE_PREFIX)
  )
}

/**
 * The Host's record still describes exactly this dialog and is pending. Its absolute deadline
 * applies even on first open halfway through the ask; the original TTL never starts again.
 */
export function boundRecordMatches(request: Confirm, info: ConfirmInfo, now: number): boolean {
  return (
    info.state === 'pending' &&
    info.expiresAt > now &&
    info.title === request.title &&
    info.message === request.message &&
    info.dialogId === request.id
  )
}

/**
 * When a plain dialog stops being answerable: `null` has no timeout. Plain extension dialogs
 * carry no absolute deadline on the wire, so a timed dialog restored from a snapshot is
 * `unverifiable` and can never be approved; a live one runs from its arrival.
 */
export function plainDialogDeadline(
  request: ExtensionUIRequest,
  restored: boolean,
  receivedAt: number,
): number | null | 'unverifiable' | 'invalid' {
  if (!('timeout' in request) || request.timeout === undefined) return null
  if (restored) return 'unverifiable'
  if (!Number.isFinite(request.timeout) || request.timeout <= 0) return 'invalid'
  return receivedAt + request.timeout
}

/** The yes and no a dialog that asks for permission offers, in its own words. */
export type ReviewedDialog =
  | { kind: 'confirm'; request: Confirm }
  | { kind: 'select'; request: Select; allow: string; deny: string }

/**
 * Dialogs whose answer grants something, so only the phone's native review may answer them:
 * every confirm, and a select offering a recognisable allow and deny (permission-gate's
 * "Dangerous command … Allow?" asks through select; `parseCommandApproval` needs the same
 * pair). Other selects, inputs and editors are ordinary replies.
 */
export function reviewedDialog(request: ExtensionUIRequest): ReviewedDialog | null {
  if (request.method === 'confirm') return { kind: 'confirm', request }
  if (request.method !== 'select') return null
  const options = approvalOptions(request.options)
  return options && { kind: 'select', request, ...options }
}

type LaneRef = { hostId: string; laneId: string; dialogId: string }
type Pending = NonNullable<ReturnType<ReturnType<ExpoApprovalDeps['lanes']>['pendingDialog']>>

/** The deadline and the Host record a dialog's review is pinned to; null when it can't be. */
async function pinDialog(session: ReviewSession, ref: LaneRef, dialog: Pending) {
  const { deps } = session
  if (!isBoundDialog(dialog.request)) {
    const deadline = plainDialogDeadline(dialog.request, dialog.restored, dialog.receivedAt)
    if (deadline === 'unverifiable' || deadline === 'invalid')
      return { deadline: null, approvable: false, record: null }
    return { deadline, approvable: true, record: null }
  }
  const approvals = machineApprovals(deps.connection, deps.now)
  const record = await approvals.inspect(ref.hostId, { dialogId: ref.dialogId }).catch(() => null)
  if (record?.state === 'pending' && record.expiresAt <= deps.now())
    return { deadline: record.expiresAt, approvable: false, record }
  if (!record || !boundRecordMatches(dialog.request, record, deps.now())) return null
  const relay = record.items.some((item) => item.confirmId)
  return { deadline: record.expiresAt, approvable: !relay, record }
}

/**
 * Native review of one lane dialog by reference: the broker's projection supplies the dialog,
 * its freshness, fence and controller; a bound confirm is also matched to `confirm.info`. The
 * exact answer goes once, at the reviewed fence, over the reviewed connection.
 */
export async function reviewLaneDialog(
  session: ReviewSession,
  ref: LaneRef,
): Promise<ReviewOutcome> {
  const { deps } = session
  const lanes = deps.lanes()
  const dialog = lanes.pendingDialog(1, ref.hostId, ref.laneId, ref.dialogId)
  const reviewed = dialog && reviewedDialog(dialog.request)
  if (!dialog || !reviewed) return 'changed'
  const c = dialog.connection
  const generation = c.incarnation().generation
  if (!decidable(deps, ref.hostId, c, generation) || dialog.controller !== session.pin.client)
    return 'unavailable'
  const pin = await session.race(pinDialog(session, ref, dialog))
  if (pin === 'cancelled' || pin === 'expired') return pin
  if (!pin) return 'changed'
  if (pin.deadline !== null && pin.deadline <= deps.now()) return 'expired'
  session.expireAt(pin.deadline)
  const request = reviewed.request
  const verdict = await askAndConfirm(session, {
    title: oneLine(request.title),
    message: request.method === 'confirm' ? request.message : request.title,
    approvable: pin.approvable,
  })
  if (verdict === 'cancelled') deps.reopen?.(dialog.handle, request)
  if (verdict !== 'approve' && verdict !== 'deny') return verdict
  const still = () => {
    const now = lanes.pendingDialog(1, ref.hostId, ref.laneId, ref.dialogId)
    return (
      session.current() &&
      decidable(deps, ref.hostId, c, generation) &&
      now?.request === dialog.request &&
      now.connection === c &&
      now.fence === dialog.fence &&
      now.controller === session.pin.client &&
      (pin.deadline === null || deps.now() < pin.deadline)
    )
  }
  if (!still()) return lostPin(session, pin.deadline)
  if (pin.record) {
    const again = await machineApprovals(deps.connection, deps.now)
      .inspect(ref.hostId, { dialogId: ref.dialogId })
      .catch(() => null)
    if (
      again?.confirmId !== pin.record.confirmId ||
      again.digest !== pin.record.digest ||
      again.expiresAt !== pin.record.expiresAt ||
      !boundRecordMatches(reviewed.request as Confirm, again, deps.now()) ||
      !still()
    )
      return lostPin(session, pin.deadline)
  }
  const approve = verdict === 'approve'
  const response =
    reviewed.kind === 'confirm'
      ? { type: 'extension_ui_response' as const, id: request.id, confirmed: approve }
      : {
          type: 'extension_ui_response' as const,
          id: request.id,
          value: approve ? reviewed.allow : reviewed.deny,
        }
  try {
    await lanes.respond(1, dialog.handle, response, { replay: false, fence: dialog.fence })
  } catch {
    return 'changed'
  }
  deps.decided?.()
  return approve ? 'approved' : 'denied'
}
