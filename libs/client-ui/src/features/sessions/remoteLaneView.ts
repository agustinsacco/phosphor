import type { HostLaneView } from '@shared/ipc'
import { laneMarker } from '@/lib/laneMarker'
import { sessionTitle } from '@/lib/sessionTitle'
import { relativeTimeShort, absoluteTime } from '@/lib/time'
import type { SubtitleSegment } from './sessionSubtitle'
import { hostLaneNeedsYou } from '@/features/home/boardSections'

/** What `remoteLaneTitle` reads when nothing (name, Host title, first prompt) names the lane. */
export const UNTITLED_LANE = 'Untitled lane'

/** What names a Host lane (its live name, Host title, first prompt), or undefined: nothing does. */
export function remoteLaneName(
  name?: string | null,
  summary?: string | null,
  first?: string,
): string | undefined {
  return sessionTitle({ explicitName: name?.trim() || summary, firstUserText: first }) ?? undefined
}

export function remoteLaneTitle(
  name?: string | null,
  summary?: string | null,
  first?: string,
): string {
  return remoteLaneName(name, summary, first) ?? UNTITLED_LANE
}

/** A Host lane's marker by This Mac's rule: its explicit choice, else derived from its branch or folder. */
export function remoteLaneMarker(
  lane: Pick<HostLaneView, 'marker' | 'branch' | 'cwd'>,
  mode: Parameters<typeof laneMarker>[3],
): string {
  return laneMarker(lane.marker, lane.branch, lane.cwd, mode)
}

/** Process lifecycle is not an agent result; unread attention is not a request for input. */
export function remoteLanePresentation(lane: HostLaneView, ready: boolean) {
  const working = ready && lane.activity === 'working'
  const running = lane.activity !== 'stopped' && lane.activity !== 'failed'
  const indicator = working
    ? 'streaming'
    : lane.attention > lane.read
      ? 'unseen'
      : ready && running
        ? 'live'
        : 'disk'
  const updatedAt = Date.parse(lane.updatedAt)
  const segments: SubtitleSegment[] = [
    {
      key: 'time',
      text: relativeTimeShort(updatedAt),
      // Same deal as a local lane's subtitle: the row shows the age, the hover
      // gives back the date and clock time it was compressed out of.
      tooltip: Number.isFinite(updatedAt) ? absoluteTime(updatedAt) : undefined,
    },
  ]
  return {
    indicator,
    segments,
    activity: working ? ('working' as const) : undefined,
    needsYou: hostLaneNeedsYou(lane),
  } as const
}
