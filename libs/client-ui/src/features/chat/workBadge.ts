import { useCurrentWork, type WorkEntry } from './currentWork'

/** A lane's subagent activity as every surface badges it. */
export interface LaneWorkBadge {
  /** Subagents running now. */
  count: number
  /** `!` while a running one needs its parent, `?` while any status is unknown. */
  mark: '!' | '?' | null
  /** Why the mark shows. */
  markTitle: string | null
}

/** Desktop's Subagents button, the wide pane tabs and the phone lane sheet read this one badge. */
export function laneWorkBadge(work: {
  entries: readonly Pick<WorkEntry, 'active' | 'attention' | 'state'>[]
  incomplete: boolean
}): LaneWorkBadge {
  const count = work.entries.reduce((sum, entry) => sum + entry.active, 0)
  const attention = work.entries.some((entry) => entry.active && entry.attention)
  const unknown =
    work.incomplete || work.entries.some((entry) => entry.state === 'status unavailable')
  const mark = attention ? '!' : unknown ? '?' : null
  const markTitle = attention ? 'Needs parent attention' : unknown ? 'Status unavailable' : null
  return { count, mark, markTitle }
}

export function useLaneWorkBadge(sessionId: string): LaneWorkBadge {
  return laneWorkBadge(useCurrentWork(sessionId))
}

/** "3 subagents active · Needs parent attention", or undefined while there is nothing to say. */
export function laneWorkSummary(badge: LaneWorkBadge): string | undefined {
  const count = badge.count
    ? `${badge.count} subagent${badge.count === 1 ? '' : 's'} active`
    : undefined
  return [count, badge.markTitle].filter(Boolean).join(' · ') || undefined
}
