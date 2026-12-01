import { machineLabel, useRemoteLanesStore } from '@/stores/remoteLanes'
import { useMachinesStore } from '@/stores/machines'

/** Compact rows identify the machine and repository without competing with the title. */
export function CompactLaneSubtitle({
  hostId,
  repoId,
  time,
}: {
  hostId?: string
  repoId?: string
  time?: string
}) {
  useMachinesStore((s) => s.machines)
  const repository = useRemoteLanesStore((s) =>
    hostId ? s.hosts[hostId]?.repositories.find((repo) => repo.id === repoId)?.name : undefined,
  )
  return (
    <span className="compact-row-meta">
      <span>{[hostId && machineLabel(hostId), repository].filter(Boolean).join(' · ')}</span>
      {time && <span data-segment="time"> · {time}</span>}
    </span>
  )
}
