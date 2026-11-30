import { useMemo } from 'react'
import { useChatStore } from '@/stores/chat'
import type { ChatItem } from './chatItems'
import { useCurrentWork } from './currentWork'

export type { WorkEntry } from './currentWork'

const NO_ITEMS: ChatItem[] = []

/**
 * `useCurrentWork` with the transcript, for the Subagents pane's supervisor handoff. Only
 * that pane needs the items, so only it re-renders with them.
 */
export function useSubagentWork(sessionId: string) {
  const work = useCurrentWork(sessionId)
  const items = useChatStore((s) => s.sessions[sessionId]?.items) ?? NO_ITEMS
  return useMemo(() => ({ ...work, items }), [work, items])
}
