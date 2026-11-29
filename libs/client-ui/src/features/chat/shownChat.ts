import { useRef } from 'react'
import { useChatStore } from '@/stores/chat'

type ChatState = ReturnType<typeof useChatStore.getState>

/**
 * A chat store selection that holds its last value while `covered` (another pane shows over
 * a chat kept mounted for its reading position), so a hidden transcript re-renders nothing
 * per token. Uncovered, it reads the store again and catches up in one render.
 */
export function useShownChat<T>(covered: boolean, select: (s: ChatState) => T): T {
  const held = useRef<{ value: T } | null>(null)
  const value = useChatStore((s) => (covered && held.current ? held.current.value : select(s)))
  held.current = { value }
  return value
}
