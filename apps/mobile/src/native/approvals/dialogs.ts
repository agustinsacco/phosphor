import { approvalOptions } from '@phosphor/shared/command-approval'
import { CONFIRM_TITLE_PREFIX, type ConfirmInfo } from '@phosphor/shared/ops'
import type { ExtensionUIRequest } from '@phosphor/shared/rpc'
import { confirmChoices, machineApprovals, reconcileDecision } from './machine'
import {
  askAndConfirm,
  changed,
  decidable,
  lostPin,
  oneLine,
  type ChangedReason,
  type ExpoApprovalDeps,
  type ReviewChoice,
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
 * carry no absolute deadline on the wire, so a timed dialog whose age is unknown (from a
 * snapshot, or replayed after a reconnect) is `unverifiable` and can never be approved; a live
 * one runs from its arrival.
 */
export function plainDialogDeadline(
  request: ExtensionUIRequest,
  ageUnknown: boolean,
  receivedAt: number,
): number | null | 'unverifiable' | 'invalid' {
  if (!('timeout' in request) || request.timeout === undefined) return null
  if (ageUnknown) return 'unverifiable'
  if (!Number.isFinite(request.timeout) || request.timeout <= 0) return 'invalid'
  return receivedAt + request.timeout
}

/** A dialog only the native review may answer, and the option a select's wording reads as deny. */
export type ReviewedDialog =
  { kind: 'confirm'; request: Confirm } | { kind: 'select'; request: Select; deny?: string }

/**
 * Every confirm and every select: a fixed set of answers can grant something, and nothing
 * trustworthy says which ones do (a permission gate is an ordinary extension request), so every
 * answer needs the biometric. Wording only styles a select's deny-like option and keeps it
 * offered when nothing else may be approved. Inputs and editors are ordinary replies.
 */
export function reviewedDialog(request: ExtensionUIRequest): ReviewedDialog | null {
  if (request.method === 'confirm') return { kind: 'confirm', request }
  if (request.method !== 'select') return null
  const deny = approvalOptions(request.options)?.deny
  return deny === undefined ? { kind: 'select', request } : { kind: 'select', request, deny }
}

type LaneRef = { hostId: string; laneId: string; dialogId: string }
type Pending = NonNullable<ReturnType<ReturnType<ExpoApprovalDeps['lanes']>['pendingDialog']>>

/** A plain dialog's deadline: the projection's `expires`, set only for a live timed arrival. */
function plainDeadline(dialog: Pending): number | null | 'unverifiable' {
  const kind = plainDialogDeadline(dialog.request, dialog.ageUnknown === true, 0)
  if (kind === null) return null
  if (typeof kind !== 'number' || dialog.expires === undefined) return 'unverifiable'
  return dialog.expires
}

/** The deadline and the Host record a dialog's review is pinned to; null when it can't be. */
async function pinDialog(session: ReviewSession, ref: LaneRef, dialog: Pending) {
  const { deps } = session
  if (!isBoundDialog(dialog.request)) {
    const deadline = plainDeadline(dialog)
    if (deadline === 'unverifiable') return { deadline: null, approvable: false, record: null }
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

/** The sheet's choices: the request's own options for a select, Deny/Approve for a confirm. */
function dialogChoices(reviewed: ReviewedDialog, approvable: boolean): ReviewChoice[] {
  if (reviewed.kind === 'confirm') return confirmChoices(approvable)
  return reviewed.request.options
    .map((label): ReviewChoice => ({ label, tone: label === reviewed.deny ? 'deny' : 'option' }))
    .filter((choice) => approvable || choice.tone === 'deny')
}

/** Only a still-pending dialog goes back to the same, still-authorized document. */
function reopenIfPending(session: ReviewSession, ref: LaneRef, dialog: Pending) {
  const lanes = session.deps.lanes()
  const now = lanes.pendingDialog(1, ref.hostId, ref.laneId, ref.dialogId)
  if (session.current() && now?.request === dialog.request)
    session.deps.reopen?.(dialog.handle, dialog.request)
}

/** The first pinned fact of a lane review that moved, or null while it may still send. */
function movedFact(
  session: ReviewSession,
  ref: LaneRef,
  dialog: Pending,
  generation: number,
  deadline: number | null,
): ChangedReason | null {
  const { deps } = session
  const c = dialog.connection
  const now = deps.lanes().pendingDialog(1, ref.hostId, ref.laneId, ref.dialogId)
  if (!session.current()) return 'pin-lost:authority'
  if (!decidable(deps, ref.hostId, c, generation)) return 'pin-lost:connection'
  if (!now || now.request !== dialog.request) return 'pin-lost:dialog'
  if (now.connection !== c) return 'pin-lost:connection'
  if (now.fence !== dialog.fence) return 'pin-lost:fence'
  if (now.controller !== session.pin.client) return 'pin-lost:controller'
  // Past the deadline `lostPin` reports `expired`, never this reason.
  if (deadline !== null && deps.now() >= deadline) return 'pin-lost:authority'
  return null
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
  if (!dialog || !reviewed) return changed(deps, 'dialog-gone')
  const c = dialog.connection
  const generation = c.incarnation().generation
  if (!decidable(deps, ref.hostId, c, generation) || dialog.controller !== session.pin.client)
    return 'unavailable'
  const pin = await session.race(pinDialog(session, ref, dialog))
  if (pin === 'cancelled' || pin === 'expired') return pin
  if (!pin) return changed(deps, 'record-mismatch')
  if (pin.deadline !== null && pin.deadline <= deps.now()) return 'expired'
  session.expireAt(pin.deadline)
  const request = reviewed.request
  const verdict = await askAndConfirm(session, {
    title: oneLine(request.title),
    message: request.method === 'confirm' ? request.message : request.title,
    choices: dialogChoices(reviewed, pin.approvable),
  })
  if (typeof verdict === 'string') {
    if (
      verdict === 'cancelled' ||
      verdict === 'busy' ||
      verdict === 'unavailable' ||
      verdict === 'enrollment-required'
    )
      reopenIfPending(session, ref, dialog)
    return verdict
  }
  const moved = () => movedFact(session, ref, dialog, generation, pin.deadline)
  const lost = moved()
  if (lost) return lostPin(session, pin.deadline, lost)
  if (pin.record) {
    const again = await machineApprovals(deps.connection, deps.now)
      .inspect(ref.hostId, { dialogId: ref.dialogId })
      .catch(() => null)
    if (
      again?.confirmId !== pin.record.confirmId ||
      again.digest !== pin.record.digest ||
      again.expiresAt !== pin.record.expiresAt ||
      !boundRecordMatches(reviewed.request as Confirm, again, deps.now())
    )
      return lostPin(session, pin.deadline, 'record-changed')
    const late = moved()
    if (late) return lostPin(session, pin.deadline, late)
  }
  const approve = verdict.choice.tone !== 'deny'
  const response =
    reviewed.kind === 'confirm'
      ? { type: 'extension_ui_response' as const, id: request.id, confirmed: approve }
      : { type: 'extension_ui_response' as const, id: request.id, value: verdict.choice.label }
  let outcome: ReviewOutcome = approve ? 'approved' : 'denied'
  try {
    await lanes.respond(1, dialog.handle, response, { replay: false, fence: dialog.fence })
  } catch (error) {
    const refused = unsent(error)
    if (refused) return changed(deps, refused)
    // The Host may have the answer. A bound record can say so; a plain dialog cannot.
    outcome = pin.record
      ? await reconcileDecision(
          deps,
          machineApprovals(deps.connection, deps.now),
          ref.hostId,
          { dialogId: ref.dialogId },
          approve,
        )
      : 'unknown'
  }
  if ((outcome === 'approved' || outcome === 'denied') && session.current()) deps.decided?.()
  return outcome
}

/** A receipt that says the Host never took the answer: not sent, or refused before running. */
function unsent(error: unknown): ChangedReason | null {
  const result = (error as { result?: { status?: unknown } } | null)?.result
  if (result?.status === 'not-sent') return 'receipt-not-sent'
  return result?.status === 'rejected' ? 'receipt-rejected' : null
}
