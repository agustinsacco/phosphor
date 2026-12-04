import { useMemo } from 'react'
import { useShallow } from 'zustand/react/shallow'
import type { LaneActivity } from '@shared/host-protocol'
import type { HostConnectionView, HostLaneView } from '@shared/ipc'
import { remoteLaneKey } from '@shared/remote-host'
import { sessionTitle } from '@/lib/sessionTitle'
import { relativeTimeShort, absoluteTime } from '@/lib/time'
import { useChatStore } from '@/stores/chat'
import { useExtensionUiStore } from '@/stores/extensionUi'
import { useSessionsStore } from '@/stores/sessions'
import { remoteLaneTitle } from './remoteLaneView'

/**
 * The lanes a machine's disclosure can offer, and the same split its counts use.
 *
 * A machine's row says `2 running · 1 needs you`. Its disclosure lists exactly
 * those lanes, because both read this module. A count and a list computed
 * separately drift, and the reader notices the list disagreeing with the number
 * beside it.
 */

/** The three states a disclosure row shows. The machine's words split on these. */
export const RUNNING_LANE_STATES = ['needs-input', 'failed', 'working'] as const
export type RunningLaneState = (typeof RUNNING_LANE_STATES)[number]

/** A lane a disclosure row can open, on this machine or another one. */
export interface RunningLane {
  /** `remoteLaneKey` for a Host lane, `local:<sessionId>` for This Mac's. */
  key: string
  title: string
  state: RunningLaneState
  /** When the lane last said anything. Absent when no source has a timestamp. */
  at?: number
  /** Where a click goes: a Host lane opens through its Host, a local one activates. */
  to: { hostId: string; laneId: string } | { sessionId: string }
}

/**
 * Lanes one machine shows before it says `+N more`. The menu that holds them has
 * had as little as 365px of room and 7 machine rows to spend it in, so three is
 * the budget: 3 sub-rows is 81px, and the machine list above it stays put.
 */
export const RUNNING_VISIBLE = 3

/** What the lane contributes to its machine, or nothing when it contributes nothing. */
export function runningLaneState(activity: LaneActivity): RunningLaneState | undefined {
  return activity === 'working' || activity === 'needs-input' || activity === 'failed'
    ? activity
    : undefined
}

/** needs-input first, then failed, then working; newest first inside each state. */
export function orderRunningLanes(lanes: RunningLane[]): RunningLane[] {
  const rank = (lane: RunningLane): number => RUNNING_LANE_STATES.indexOf(lane.state)
  return [...lanes].sort((a, b) => {
    if (rank(a) !== rank(b)) return rank(a) - rank(b)
    return (b.at ?? 0) - (a.at ?? 0)
  })
}

/** One Host lane, or nothing when its activity asks for no attention. */
function hostRunningLane(hostId: string, lane: HostLaneView): RunningLane | undefined {
  const state = runningLaneState(lane.activity)
  if (!state) return undefined
  const at = Date.parse(lane.updatedAt)
  return {
    key: remoteLaneKey(hostId, lane.laneId),
    title: remoteLaneTitle(undefined, lane.title),
    state,
    at: Number.isNaN(at) ? undefined : at,
    to: { hostId, laneId: lane.laneId },
  }
}

/**
 * A ready Host's lanes that work or wait, ordered. A Host that is not ready keeps
 * the stale lane list it still holds to itself: its row says `Connecting…` or
 * `Host offline` rather than counts, and a disclosure under those words would list
 * lanes nothing has confirmed.
 */
export function runningLanesOnHost(hostId: string, host?: HostConnectionView): RunningLane[] {
  if (host?.state !== 'ready') return []
  return orderRunningLanes(host.lanes.flatMap((lane) => hostRunningLane(hostId, lane) ?? []))
}

/** The `running` and `needsYou` half of a machine's counts, read off its lanes. */
export function runningLaneCounts(lanes: RunningLane[]): { running: number; needsYou: number } {
  const running = lanes.filter((lane) => lane.state === 'working').length
  return { running, needsYou: lanes.length - running }
}

/** The age on a row's right edge, with the date it compressed out one hover away. */
export function runningLaneAge(at?: number): { text: string; tooltip?: string } {
  if (at === undefined) return { text: '' }
  return { text: relativeTimeShort(at), tooltip: absoluteTime(at) }
}

/** What a screen reader hears for one lane row: the action, then the state. */
export function runningLaneLabel(lane: RunningLane): string {
  const state =
    lane.state === 'working' ? 'working' : lane.state === 'failed' ? 'failed' : 'needs you'
  return `Open ${lane.title}, ${state}${lane.at === undefined ? '' : `, ${runningLaneAge(lane.at).text}`}`
}

/** One local lane's signals, in the order `useLocalRunningLanes` reads them back. */
type LocalSignals = [
  /** The live session's phosphor id. */
  id: string,
  streaming: boolean,
  crashed: boolean,
  /** Wall-clock ms the current run started, or 0 while nothing runs. */
  startedAt: number,
  name: string,
]

/**
 * This Mac's in-app lanes that work or wait, in the same order and split as a Host
 * machine's. A crashed run that still reports itself streaming is one failed row,
 * not a row counted twice: the machine's words come from this list.
 *
 * The chat store replaces `sessions` on every streamed token, so its signals are
 * subscribed as one JSON string and the memo re-runs only when a signal or a name
 * changes — the same trick `useLiveSessionNames` uses for a lane search.
 */
export function useLocalRunningLanes(): RunningLane[] {
  // `live` and `disk` change identity only when a lane starts, ends or is
  // rescanned, so reading the objects costs nothing while a lane streams.
  const live = useSessionsStore((s) => s.live)
  const asked = useExtensionUiStore(useShallow((s) => s.dialogs.map((d) => d.sessionId)))
  const entries = useMemo(
    () => Object.values(live).filter((entry) => entry.target?.kind !== 'remote'),
    [live],
  )
  const local = useMemo(() => new Set(entries.map((entry) => entry.phosphorId)), [entries])
  const signals = useChatStore((s) => {
    const rows: LocalSignals[] = []
    for (const [id, session] of Object.entries(s.sessions)) {
      if (!local.has(id)) continue
      rows.push([
        id,
        session.isStreaming,
        !!session.error,
        session.agentStartedAt ?? 0,
        session.meta?.sessionName ?? '',
      ])
    }
    return JSON.stringify(rows)
  })
  const disk = useSessionsStore((s) => s.disk)
  return useMemo(() => {
    const want = new Set(asked)
    const chat = new Map<string, LocalSignals>(
      (JSON.parse(signals) as LocalSignals[]).map((row) => [row[0], row]),
    )
    const lanes = entries.flatMap<RunningLane>((entry) => {
      const phosphorId = entry.phosphorId
      const signal = chat.get(phosphorId)
      if (!signal) return []
      const state: RunningLaneState | undefined = signal[2]
        ? 'failed'
        : want.has(phosphorId)
          ? 'needs-input'
          : signal[1]
            ? 'working'
            : undefined
      if (!state) return []
      const meta = disk[entry.workspacePath]?.find((m) => m.path === entry.diskPath)
      return [
        {
          key: `local:${phosphorId}`,
          title:
            sessionTitle(
              { explicitName: signal[4] || meta?.name, firstUserText: meta?.firstUserText },
              { elide: false },
            ) ?? 'Untitled session',
          state,
          at: signal[3] || meta?.mtimeMs,
          to: { sessionId: phosphorId },
        },
      ]
    })
    return orderRunningLanes(lanes)
  }, [entries, signals, asked, disk])
}
