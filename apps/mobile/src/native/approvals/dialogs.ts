import { approvalOptions } from '@phosphor/shared/command-approval'
import { CONFIRM_TITLE_PREFIX, type ConfirmInfo } from '@phosphor/shared/ops'
import type { ExtensionUIRequest } from '@phosphor/shared/rpc'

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
