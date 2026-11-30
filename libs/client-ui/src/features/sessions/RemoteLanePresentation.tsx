import { useCompactPresentation } from '@/platform/Platform'
import { CompactLaneSubtitle } from './CompactLaneSubtitle'
import clsx from 'clsx'
import { PrBadge } from './PrBadge'
import { AgentDots, AgentStack, useHostLaneSessionId, useLaneWork } from './LaneAgents'
import { useRemoteLanePrs } from './lanePrMenu'
import { useLanePrefsStore } from '@/stores/lanePrefs'
import type { HostLaneView } from '@shared/ipc'
import { useId } from 'react'
import { useChatStore } from '@/stores/chat'
import { useSessionsStore } from '@/stores/sessions'
import { REMOTE_NOT_READY } from '@/stores/remoteLanes'
import { LANE_ROW_CLASS, LaneRow, SESSION_TITLE_CLASS, SubtitleSegments } from './SidebarPrimitives'
import { SelectableIndicator, type LaneSelect } from './LaneSelect'
import { PinIcon } from '@/components/icons'
import { LaneWorkspaceBadge } from './LaneWorkspaceBadge'
import { laneRowBody } from './laneRowBody'
import { remoteLaneName, remoteLanePresentation, UNTITLED_LANE } from './remoteLaneView'
import { useHostLaneOpenInFlight } from '@/stores/hostLaneOpen'

/**
 * A Host lane's one title on every surface (row, phone and wide headers, Desktop's top
 * bar): subscribed transcript metadata wins over a lagging Host scan unless the lane
 * stopped or failed, then the Host's title, then the first prompt. Undefined while the
 * Host has not listed the lane, or when nothing names it: each surface then shows its own
 * placeholder. It subscribes to the resolved string only, so a streaming delta that changes
 * neither input re-renders nothing. A caller that knows the lane's session passes it
 * (`sessionId`) instead of having the live sessions searched.
 */
export function useRemoteLaneName(
  lane: HostLaneView | undefined,
  hostId?: string,
  sessionId?: string,
): string | undefined {
  const found = useSessionsStore(
    (s) =>
      sessionId ??
      (hostId && lane
        ? Object.values(s.live).find(
            (e) =>
              e.target?.kind === 'remote' && e.target.hostId === hostId && e.laneId === lane.laneId,
          )?.phosphorId
        : undefined),
  )
  return useChatStore((s) => {
    if (!lane) return undefined
    const chat = found ? s.sessions[found] : undefined
    const name =
      lane.activity === 'stopped' || lane.activity === 'failed'
        ? undefined
        : chat?.meta?.sessionName
    // The first prompt is the last resort: looked up only when nothing else names the lane.
    if ((name?.trim() || lane.title)?.trim()) return remoteLaneName(name, lane.title)
    const first = chat?.items.find((item) => item.kind === 'user')
    return remoteLaneName(name, lane.title, first?.kind === 'user' ? first.text : undefined)
  })
}

/** `useRemoteLaneName`, with "Untitled lane" when nothing names a listed lane. */
export function useRemoteLaneTitle(lane: HostLaneView, hostId?: string, sessionId?: string): string
export function useRemoteLaneTitle(
  lane: HostLaneView | undefined,
  hostId?: string,
  sessionId?: string,
): string | undefined
export function useRemoteLaneTitle(
  lane: HostLaneView | undefined,
  hostId?: string,
  sessionId?: string,
): string | undefined {
  const name = useRemoteLaneName(lane, hostId, sessionId)
  return lane ? (name ?? UNTITLED_LANE) : undefined
}

type RemoteLanePresentationProps = Omit<React.ComponentProps<typeof LaneRow>, 'children'> & {
  lane: HostLaneView
  hostId?: string
  title: string
  titleEditor?: React.ReactNode
  ready?: boolean
  active?: boolean
  /** Its open is running, selected or not (`useHostLaneOpenInFlight`). */
  opening?: boolean
  pinned?: boolean
  /** The lane's folder, for rows that mix folders (the Pinned section). */
  workspaceName?: string
  /** The marker slot; absent when markers are off. */
  marker?: React.ReactNode
  /** The row's box in its folder's bulk-delete selection. */
  select?: LaneSelect
}

/** The Host lane row's surface; `RemoteLaneRow` supplies its handlers, menu and marker. */
export function RemoteLanePresentation({
  lane,
  hostId,
  title,
  titleEditor,
  ready = true,
  active = false,
  opening = false,
  pinned = false,
  workspaceName,
  marker,
  select,
  ...props
}: RemoteLanePresentationProps): React.JSX.Element {
  const compact = useCompactPresentation()
  const prs = useRemoteLanePrs(hostId, lane)
  const work = useLaneWork(useHostLaneSessionId(hostId, lane.laneId))
  const showPr = useLanePrefsStore((s) => s.lanes.prStatus)
  const description = useId()
  const view = remoteLanePresentation(lane, ready)
  const inFlight = useHostLaneOpenInFlight(hostId ?? '', lane.laneId) && hostId !== undefined
  const activity = opening || inFlight ? 'opening' : view.activity
  const rowProps = {
    'aria-label': title,
    'aria-describedby': description,
    'aria-current': active ? ('page' as const) : undefined,
    'data-testid': 'remote-session-row',
    'data-activity': activity,
    className: active ? 'bg-sidebar-active' : 'hover:bg-sidebar-hover',
  }
  const indicator = <SelectableIndicator state={view.indicator} select={select} />
  const badges = laneBadges(work.agents, showPr ? prs : undefined)
  const body = laneRowBody({
    ...laneLeading(compact, marker, indicator),
    title: titleEditor ?? <span className={SESSION_TITLE_CLASS}>{title}</span>,
    subtitleClassName:
      'text-text-secondary @container/lane-line flex items-center gap-1 text-base leading-4',
    subtitle: compact ? (
      <CompactLaneSubtitle
        hostId={hostId}
        repoId={lane.repositoryId}
        time={view.segments.find((s) => s.key === 'time')?.text}
      />
    ) : (
      <>
        <SubtitleSegments segments={view.segments} activity={activity} doing={work.doing} />
        {view.needsYou && <span className="text-warning shrink-0">needs you</span>}
        {badges}
      </>
    ),
    trailing: (
      <LaneTrailing {...{ compact, workspaceName, pinned, badges }} needsYou={view.needsYou} />
    ),
  })
  return (
    <>
      {titleEditor ? (
        <div {...rowProps} className={clsx(LANE_ROW_CLASS, rowProps.className)}>
          {body}
        </div>
      ) : (
        <LaneRow
          disabled={!ready}
          tooltip={!ready ? REMOTE_NOT_READY : title}
          {...rowProps}
          {...props}
        >
          {body}
        </LaneRow>
      )}
      {active && work.agents && <AgentStack agents={work.agents} />}
      <span id={description} className="sr-only">
        {compact && <CompactLaneSubtitle hostId={hostId} repoId={lane.repositoryId} />}
        {laneDescription(view, activity, pinned)}
      </span>
    </>
  )
}

function laneLeading(compact: boolean, marker: React.ReactNode, indicator: React.ReactNode) {
  if (!compact || !marker) return { marker, indicator }
  return {
    indicator: (
      <span className="compact-lane-marker">
        {marker}
        <span className="compact-lane-marker-status">{indicator}</span>
      </span>
    ),
  }
}

function LaneTrailing({
  compact,
  workspaceName,
  pinned,
  badges,
  needsYou,
}: {
  compact: boolean
  workspaceName?: string
  pinned: boolean
  badges: React.ReactNode
  needsYou: boolean
}) {
  return (
    <>
      {!compact && workspaceName && <LaneWorkspaceBadge name={workspaceName} />}
      {compact && needsYou && (
        <span className="text-warning shrink-0 text-xs" aria-hidden>
          ●
        </span>
      )}
      {compact && badges}
      {pinned && (
        <span data-testid="lane-pin" className="shrink-0">
          <PinIcon className="text-text-tertiary" />
        </span>
      )}
    </>
  )
}

function laneBadges(
  agents: ReturnType<typeof useLaneWork>['agents'],
  prs?: ReturnType<typeof useRemoteLanePrs>,
) {
  return (
    <span className="ml-auto flex shrink-0 items-center gap-1.5">
      {agents && <AgentDots agents={agents} />}
      {prs && <PrBadge prs={prs} />}
    </span>
  )
}

/** What a screen reader hears after the title: pin, state, activity, then the subtitle. */
function laneDescription(
  view: ReturnType<typeof remoteLanePresentation>,
  activity: string | undefined,
  pinned: boolean,
): string {
  const stateLabel = {
    streaming: '',
    unseen: 'Unread activity. ',
    live: 'Live session. ',
    disk: 'Stored session. ',
  }[view.indicator]
  const details = view.segments.map((segment) => segment.text).join(' · ')
  const doing = activity === 'working' ? 'Working. ' : activity === 'opening' ? 'Opening. ' : ''
  return `${pinned ? 'Pinned. ' : ''}${stateLabel}${doing}${details}${view.needsYou ? ' · needs you' : ''}`
}
