import { LocalLanePreviewRow } from '@/features/machines/LocalLanePreview'
import { RemoteLaneRow } from '@/features/sessions/RemoteLaneRow'
import { SectionLabel, WorkspaceGroupSkeletons } from '@/features/sessions/SidebarPrimitives'
import { useMachinesStore } from '@/stores/machines'
import { useRemoteLanesStore } from '@/stores/remoteLanes'
import { homeSections, type BoardLane } from './boardSections'
import { useBoardLanes } from './useBoardLanes'
import type { MachineAsk, MachineAskList } from '@/features/agent-control/approvalQuery'
import { MachineAskRows } from '@/features/agent-control/MachineAskRows'

function BoardRow({ entry }: { entry: BoardLane }): React.JSX.Element {
  return entry.kind === 'host' ? (
    <RemoteLaneRow
      hostId={entry.hostId}
      lane={entry.lane}
      ready={entry.ready}
      workspaceName={entry.where}
    />
  ) : (
    <LocalLanePreviewRow lane={entry.lane} workspaceName={entry.where} />
  )
}

function Section({
  title,
  lanes,
  asks,
  onReview,
}: {
  title: string
  lanes: BoardLane[]
  /** Machines' own asks, listed first (Needs you only). */
  asks?: MachineAskList
  onReview?: (ask: MachineAsk) => void
}) {
  const count = lanes.length + (asks?.asks.length ?? 0)
  if (!count && !asks?.stale) return null
  return (
    <section aria-label={title} className="home-board-section">
      <SectionLabel>
        {title} · {count}
      </SectionLabel>
      {asks && onReview && (
        <MachineAskRows asks={asks.asks} stale={asks.stale} onReview={onReview} />
      )}
      {lanes.map((entry) => (
        <BoardRow key={entry.key} entry={entry} />
      ))}
    </section>
  )
}

/**
 * Every machine's lanes in the order to look at them: what waits on you, what is running,
 * then where you were. The same board is Desktop's All machines home and the browser's
 * Home; each row is the machine's own lane row, menu included. The browser's Home also
 * lists machines' own asks in Needs you (`machineAsks`).
 */
export function HomeBoard({
  machineAsks,
  onReviewAsk,
}: {
  /** Machines' own asks for Needs you, where the shell reads them (`usePendingApprovals`). */
  machineAsks?: MachineAskList
  /** Opens an ask's Review, which the shell holds (`AskReview`). */
  onReviewAsk?: (ask: MachineAsk) => void
} = {}): React.JSX.Element {
  const lanes = useBoardLanes()
  const firstLoad = useRemoteLanesStore((s) => s.snapshotStatus === 'loading')
  const loadingMachines = useMachinesStore((s) => s.loading && s.machines.length === 0)
  const { needsYou, working, recent } = homeSections(lanes)
  if (!lanes.length && !machineAsks?.asks.length && !machineAsks?.stale)
    return firstLoad || loadingMachines ? (
      <WorkspaceGroupSkeletons />
    ) : (
      <p className="text-text-secondary px-2 py-4 text-base">
        No lanes yet. Start one with New lane.
      </p>
    )
  return (
    <div data-testid="home-board" className="home-board">
      <Section title="Needs you" lanes={needsYou} asks={machineAsks} onReview={onReviewAsk} />
      <Section title="Working" lanes={working} />
      <Section title="Recent" lanes={recent} />
    </div>
  )
}
