import { SUBAGENT_SUPERVISOR_REQUEST_TYPE } from '@phosphor/shared/subagent-evidence'
import type { ChatItem, ChatSessionState } from './chatItems'

/** What the work projection (`currentWork`) reads from a chat. */
export type WorkChat = Pick<
  ChatSessionState,
  'items' | 'tools' | 'isStreaming' | 'error' | 'agentStartedAt'
>

/**
 * An item's part in the projection: the item, and the key two parts compare by. A value
 * key where only kind or tool identity is read (so a prose delta to a turn that called a
 * tool compares equal), the item itself where its details are read. Null: not read.
 */
interface WorkPart {
  key: unknown
  item: ChatItem
}

function workPart(item: ChatItem): WorkPart | null {
  if (item.kind === 'user') return { key: 'user', item }
  if (item.kind === 'divider')
    return item.variant === 'compaction' && item.reason !== 'manual'
      ? { key: 'auto-compaction', item }
      : null
  if (item.kind === 'custom')
    return item.customType === 'subagent-notify' ||
      item.customType === SUBAGENT_SUPERVISOR_REQUEST_TYPE
      ? { key: item, item }
      : null
  if (item.kind !== 'assistant' || item.timestamp === undefined) return null
  const calls = item.blocks.flatMap((block) => (block.type === 'tool' ? [block.toolCallId] : []))
  return calls.length ? { key: `assistant:${item.timestamp}:${calls.join(',')}`, item } : null
}

/** Each item object's part, worked out once: a delta makes one new item, not a new history. */
const parts = new WeakMap<ChatItem, WorkPart | null>()
function cachedPart(item: ChatItem): WorkPart | null {
  if (parts.has(item)) return parts.get(item)!
  const part = workPart(item)
  parts.set(item, part)
  return part
}

const EMPTY_VIEW: WorkChat = Object.freeze({
  items: [],
  tools: Object.freeze({}),
  isStreaming: false,
  error: null,
  agentStartedAt: null,
})

interface HeldView {
  chat: ChatSessionState
  keys: unknown[]
  view: WorkChat
}
/** Keyed by the tools object, which a prose delta keeps: the previous view to compare with. */
const views = new WeakMap<object, HeldView>()

/**
 * The part of a chat the work projection reads, as the same object for as long as that
 * part is unchanged: text and thinking deltas, which change only prose, keep it. Callers
 * key shared projections by it (`useCurrentWork`).
 */
export function workView(chat: ChatSessionState | undefined): WorkChat {
  if (!chat) return EMPTY_VIEW
  // A partial state (a test's, or one being built) reads as empty where it has no field.
  const tools = chat.tools ?? EMPTY_VIEW.tools
  const held = views.get(tools)
  if (held?.chat === chat) return held.view
  const kept = (chat.items ?? []).flatMap((item) => cachedPart(item) ?? [])
  const keys = kept.map((part) => part.key)
  if (
    held &&
    held.view.isStreaming === chat.isStreaming &&
    held.view.error === chat.error &&
    held.view.agentStartedAt === chat.agentStartedAt &&
    held.keys.length === keys.length &&
    held.keys.every((key, i) => Object.is(key, keys[i]))
  ) {
    views.set(tools, { ...held, chat })
    return held.view
  }
  const view: WorkChat = {
    items: kept.map((part) => part.item),
    tools,
    isStreaming: chat.isStreaming,
    error: chat.error,
    agentStartedAt: chat.agentStartedAt,
  }
  views.set(tools, { chat, keys, view })
  return view
}
