import type { createHostConnection } from '@phosphor/host-client/connection'
import { opsRun } from '@phosphor/host-client/ops'
import { parseConfirmInfo } from '@phosphor/shared/host-protocol-ops'
import type { ConfirmInfo } from '@phosphor/shared/ops'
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

type Connection = ReturnType<typeof createHostConnection>

/** The Host's authoritative record of one ask; the shared parser refuses anything inexact. */
function info(data: unknown): ConfirmInfo {
  const parsed = parseConfirmInfo(data)
  if (!parsed) throw new Error('Unreadable approval.')
  return parsed
}

export function machineApprovals(
  connection: (hostId: string) => Connection | undefined,
  now: () => number,
) {
  const run = approvalRun(connection)
  const pending = (i: ConfirmInfo) => i.state === 'pending' && i.expiresAt > now()
  const inspect = async (hostId: string, args: { confirmId: string } | { dialogId: string }) =>
    info(await run(hostId, 'confirm.info', args))
  return {
    inspect,
    async list(hostId: string) {
      const data = await run(hostId, 'confirm.list', {})
      if (!Array.isArray(data)) throw new Error('Unreadable approval list.')
      return data.map(info).filter((i) => pending(i) && i.origin.kind !== 'agent')
    },
    async decide(
      hostId: string,
      reviewed: ConfirmInfo,
      approve: boolean,
      stillReviewed?: () => void,
      /** Called as the decision goes on the wire: any later failure is uncertain. */
      sent?: () => void,
    ) {
      const c = connection(hostId),
        generation = c?.incarnation().generation
      if (!c) throw new Error('Machine approvals unavailable.')
      stillReviewed?.()
      const current = info(
        await run(hostId, 'confirm.info', { confirmId: reviewed.confirmId }, false, c, generation),
      )
      if (
        !pending(current) ||
        !pending(reviewed) ||
        current.confirmId !== reviewed.confirmId ||
        current.digest !== reviewed.digest ||
        current.origin.kind === 'agent' ||
        current.expiresAt !== reviewed.expiresAt
      )
        throw new Error('Approval is no longer current.')
      // Relay targets must be reviewed on their own Hosts. Never fan out an approval.
      if (approve && current.items.some((i) => i.confirmId))
        throw new Error('Review each target on its Host.')
      const settled = info(
        await run(
          hostId,
          approve ? 'confirm.approve' : 'confirm.deny',
          { confirmId: current.confirmId },
          true,
          c,
          generation,
          stillReviewed,
          sent,
        ),
      )
      if (
        settled.confirmId !== current.confirmId ||
        settled.digest !== current.digest ||
        settled.state !== (approve ? 'approved' : 'denied')
      )
        throw new Error('Decision not confirmed. Check the current approval.')
      return settled
    },
  }
}

function approvalRun(connection: (hostId: string) => Connection | undefined) {
  return async function run(
    hostId: string,
    op: string,
    args: Record<string, string>,
    write = false,
    c = connection(hostId),
    generation = c?.incarnation().generation,
    stillReviewed?: () => void,
    sent?: () => void,
  ) {
    function check() {
      const view = c?.snapshot()
      if (
        !c ||
        connection(hostId) !== c ||
        generation !== c.incarnation().generation ||
        view?.state !== 'ready' ||
        !view.ops ||
        !view.capabilities.includes('sessions.read') ||
        (write && !view.capabilities.includes('sessions.control'))
      )
        throw new Error('Machine approvals unavailable.')
    }
    check()
    stillReviewed?.()
    sent?.()
    // A decision is sent once: a lost transport reads as unknown, never as a resend.
    const result = await opsRun(c!, { op, args }, write ? { write, replay: false } : { write })
    check()
    if (result.status !== 'ok')
      throw new Error(result.status === 'denied' ? result.code : 'Approval not confirmed.')
    return result.data
  }
}

/**
 * After a decision whose answer was lost: one fresh `confirm.info` read through the same
 * surface-authorized path. A settled record says what happened; anything else is unknown.
 */
export async function reconcileDecision(
  deps: Pick<ExpoApprovalDeps, 'diagnose'>,
  approvals: ReturnType<typeof machineApprovals>,
  hostId: string,
  key: { confirmId: string } | { dialogId: string },
  approve: boolean,
): Promise<ReviewOutcome> {
  const record = await approvals.inspect(hostId, key).catch(() => null)
  if (record?.state === (approve ? 'approved' : 'denied')) return approve ? 'approved' : 'denied'
  if (record && record.state !== 'pending') return changed(deps, 'settled-otherwise')
  return 'unknown'
}

/**
 * Native review of one machine ask by reference: re-read `confirm.info` over the broker's own
 * connection, show it, take the verdict and biometric, then send that exact decision once.
 */
export async function reviewMachineConfirm(
  session: ReviewSession,
  ref: { hostId: string; confirmId: string },
): Promise<ReviewOutcome> {
  const { deps } = session
  const c = deps.connection(ref.hostId)
  if (!c) return 'unavailable'
  const generation = c.incarnation().generation
  if (!decidable(deps, ref.hostId, c, generation) || !c.snapshot().ops) return 'unavailable'
  const approvals = machineApprovals(deps.connection, deps.now)
  const info = await session.race(
    approvals.inspect(ref.hostId, { confirmId: ref.confirmId }).catch(() => null),
  )
  if (info === 'cancelled' || info === 'expired') return info
  if (!info || info.confirmId !== ref.confirmId || info.origin.kind === 'agent')
    return changed(deps, 'record-mismatch')
  if (info.state === 'expired') return 'expired'
  if (info.state !== 'pending') return changed(deps, 'record-mismatch')
  if (info.expiresAt <= deps.now()) return 'expired'
  session.expireAt(info.expiresAt)
  // Relay targets are reviewed on their own machines. Never fan out an approval.
  const relay = info.items.some((item) => item.confirmId)
  const verdict = await askAndConfirm(session, {
    title: info.title,
    message:
      `Requested by ${oneLine(info.origin.label)} · ${info.op}\n\n${info.message}` +
      (relay ? '\n\nReview each target on its machine.' : ''),
    choices: confirmChoices(!relay),
  })
  if (typeof verdict === 'string') return verdict
  const approve = verdict.choice.tone !== 'deny'
  let lost: ChangedReason = 'receipt-not-sent'
  const pinned = () => {
    if (!session.current()) lost = 'pin-lost:authority'
    else if (!decidable(deps, ref.hostId, c, generation)) lost = 'pin-lost:connection'
    else return
    throw new Error('Review changed.')
  }
  let sent = false
  let outcome: ReviewOutcome = approve ? 'approved' : 'denied'
  try {
    pinned()
    await approvals.decide(ref.hostId, info, approve, pinned, () => (sent = true))
  } catch {
    if (!sent) return lostPin(session, info.expiresAt, lost)
    outcome = await reconcileDecision(
      deps,
      approvals,
      ref.hostId,
      { confirmId: info.confirmId },
      approve,
    )
  }
  if ((outcome === 'approved' || outcome === 'denied') && session.current()) deps.decided?.()
  return outcome
}

/** A yes/no ask: Deny always, Approve only when it may be approved here. */
export function confirmChoices(approvable: boolean): ReviewChoice[] {
  return [
    { label: 'Deny', tone: 'deny' },
    ...(approvable ? [{ label: 'Approve', tone: 'approve' as const }] : []),
  ]
}
