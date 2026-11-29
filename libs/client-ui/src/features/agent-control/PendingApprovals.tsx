import { useMemo, useState } from 'react'
import { Button } from '@/components/form'
import type { ConfirmInfo } from '@phosphor/shared/ops'
import { runAgentOp, useOpsConnection } from './agentOps'
import { Review } from './AgentConfirmSheet'
import { LoadError } from './useOpRead'
import { refreshPendingApprovals, usePendingApprovals, type ApprovalSource } from './approvalQuery'

/** Settings → Agent: this machine's pending approvals, from the shared query. */
export function PendingApprovals({ machine }: { machine: string }) {
  const connection = useOpsConnection(machine) ?? machine
  const sources = useMemo(() => [{ machine, connection }], [machine, connection])
  const [held] = usePendingApprovals(sources, true)
  const asks = held?.asks ?? null
  const error = held?.error ?? null
  // The ask itself, not its id: a refresh that drops it must not close an open Review.
  const [selected, setSelected] = useState<ConfirmInfo | null>(null)
  return (
    <section>
      <h3 className="font-semibold">Pending approvals</h3>
      {error != null && asks === null && (
        <LoadError error={error} retry={() => refreshPendingApprovals(sources[0]!)} />
      )}
      {error != null && asks !== null && <StaleApprovals source={sources[0]!} />}
      {asks?.length === 0 && <p>No requests waiting for approval.</p>}
      <ul>
        {asks?.map((i) => (
          <li key={i.confirmId} className="flex items-center justify-between gap-2 py-2">
            <span>
              {i.title} · {i.origin.label}
            </span>
            <Button onClick={() => setSelected(i)}>Review</Button>
          </li>
        ))}
      </ul>
      {selected && (
        <AskReview source={sources[0]!} info={selected} onClose={() => setSelected(null)} />
      )}
    </section>
  )
}

/** The quiet marker over a list kept from before a failed read. */
export function StaleApprovals({ source }: { source?: ApprovalSource }) {
  return (
    <p role="status" className="text-text-tertiary text-sm">
      Could not refresh requests; showing the last list.{' '}
      {source && <Button onClick={() => refreshPendingApprovals(source)}>Retry</Button>}
    </p>
  )
}

/** Review a machine's ask; answering it reads that machine's list again. */
export function AskReview({
  source,
  info,
  onClose,
}: {
  source: ApprovalSource
  info: ConfirmInfo
  onClose: () => void
}) {
  return (
    <Review
      key={info.digest}
      info={info}
      onClose={onClose}
      answer={async (approved) => {
        await runAgentOp(source.machine, approved ? 'confirm.approve' : 'confirm.deny', {
          confirmId: info.confirmId,
        })
        onClose()
        refreshPendingApprovals(source)
      }}
    />
  )
}
