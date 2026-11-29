import type { createHostConnection } from '@phosphor/host-client/connection'
import { opsRun } from '@phosphor/host-client/ops'
import { parseConfirmInfo } from '@phosphor/shared/host-protocol-ops'
import type { ConfirmInfo } from '@phosphor/shared/ops'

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
    // A decision is sent once: a lost transport reads as unknown, never as a resend.
    const result = await opsRun(c!, { op, args }, write ? { write, replay: false } : { write })
    check()
    if (result.status !== 'ok')
      throw new Error(result.status === 'denied' ? result.code : 'Approval not confirmed.')
    return result.data
  }
}
