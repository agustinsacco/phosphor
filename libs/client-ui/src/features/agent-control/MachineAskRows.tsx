import { useState } from 'react'
import { LaneRow, SESSION_TITLE_CLASS } from '@/features/sessions/SidebarPrimitives'
import { machineLabel } from '@/stores/remoteLanes'
import type { MachineAsk } from './approvalQuery'
import { AskReview, StaleApprovals } from './PendingApprovals'

/**
 * Home's Needs you rows for machines' own asks (a lane's asks show as that lane). Each
 * opens the same Review Settings → Agent does.
 */
export function MachineAskRows({
  asks,
  stale,
}: {
  asks: readonly MachineAsk[]
  stale: boolean
}): React.JSX.Element {
  const [open, setOpen] = useState<MachineAsk | null>(null)
  return (
    <>
      {stale && <StaleApprovals />}
      {asks.map((ask) => (
        <LaneRow
          key={`${ask.source.machine}:${ask.info.confirmId}`}
          aria-label={`Review ${ask.info.title}`}
          onClick={() => setOpen(ask)}
        >
          <span className="min-w-0 flex-1">
            <span className={SESSION_TITLE_CLASS}>{ask.info.title}</span>
            <span className="text-text-tertiary block truncate text-sm">
              {ask.info.origin.label} · {machineLabel(ask.source.machine)} · Review
            </span>
          </span>
        </LaneRow>
      ))}
      {open && <AskReview source={open.source} info={open.info} onClose={() => setOpen(null)} />}
    </>
  )
}
