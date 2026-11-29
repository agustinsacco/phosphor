import { useMemo } from 'react'
import type { HostLaneView } from '@shared/ipc'
import { sessionTitle } from '@/lib/sessionTitle'
import { useNavigation } from '@/navigation/Navigation'
import { pendingLaneCreates, useLaneCreatesStore, type LaneCreate } from '@/stores/laneCreates'
import { useLanePrefsStore } from '@/stores/lanePrefs'
import { useRemoteLanesStore } from '@/stores/remoteLanes'
import { useSessionsStore } from '@/stores/sessions'
import { LaneMarker } from './LaneMarker'
import { laneRowBody } from './laneRowBody'
import { LaneRow, SESSION_TITLE_CLASS, SessionIndicator } from './SidebarPrimitives'

const NO_LANES: readonly HostLaneView[] = []

function promptReceipt(create: LaneCreate): string {
  const excerpt = sessionTitle({ firstUserText: create.text })
  if (excerpt) return `“${excerpt}”`
  const files = create.attachments
  return files.length === 1 ? files[0]!.name || '1 attachment' : `${files.length} attachments`
}

/** Each receipt gives way to its lane's row once the Host lists it. */
export function LaneCreateRows({
  hostId,
  repositoryId,
  unlisted,
}: {
  hostId: string
  /** Absent: the Host's, in every folder (its lanes are not listed while it is down). */
  repositoryId?: string
  /** Down: its cached lanes are not shown, so none of them stands in for a placeholder. */
  unlisted?: boolean
}): React.JSX.Element | null {
  const { navigate } = useNavigation()
  const creates = useLaneCreatesStore((s) => s.creates)
  const cached = useRemoteLanesStore((s) => s.hosts[hostId]?.lanes)
  const lanes = unlisted ? NO_LANES : cached
  const shown = useSessionsStore((s) => s.opening?.create)
  const showMarkers = useLanePrefsStore((s) => s.lanes.markers !== 'off')
  const pending = useMemo(
    () => pendingLaneCreates(creates, hostId, repositoryId, lanes),
    [creates, hostId, repositoryId, lanes],
  )
  if (!pending.length) return null
  return (
    <>
      {pending.map((create) => {
        const status = create.failure
          ? 'Couldn’t start'
          : create.checking
            ? 'Checking with the Host…'
            : 'Starting lane…'
        const receipt = promptReceipt(create)
        return (
          <LaneRow
            key={create.id}
            tooltip={receipt}
            aria-label={`${status}: ${receipt}`}
            aria-current={shown === create.id ? 'page' : undefined}
            data-testid="lane-create-row"
            data-activity={create.failure ? undefined : 'starting'}
            className={shown === create.id ? 'bg-sidebar-active' : 'hover:bg-sidebar-hover'}
            onClick={() => navigate({ to: 'new', machine: hostId, create: create.id })}
          >
            {laneRowBody({
              indicator: <SessionIndicator state={create.failure ? 'disk' : 'live'} />,
              marker: showMarkers && <LaneMarker marker="" />,
              title: (
                <span className={SESSION_TITLE_CLASS}>
                  {create.failure ? <span className="text-warning">{status}</span> : status}
                </span>
              ),
              subtitleClassName: 'text-text-secondary block truncate text-base leading-4',
              subtitle: receipt,
            })}
          </LaneRow>
        )
      })}
    </>
  )
}
