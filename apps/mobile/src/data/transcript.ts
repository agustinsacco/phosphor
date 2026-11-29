import type { LaneProjectionView } from '@phosphor/host-client/projection'
import type { AgentMessage } from '@phosphor/shared/rpc'

export interface ChatLine {
  id: string
  role: 'user' | 'assistant'
  text: string
  streaming: boolean
}
/** Plain text for the compact chat. Rich tools, thinking and UI events remain in projection. */
export function transcript(view: LaneProjectionView | null): ChatLine[] {
  const rows: ChatLine[] = []
  if (!view) return rows
  function append(m: AgentMessage) {
    if (m?.role !== 'assistant' && m?.role !== 'user') return
    const text =
      typeof m.content === 'string'
        ? m.content
        : Array.isArray(m.content)
          ? m.content
              .flatMap((b) => (b?.type === 'text' && typeof b.text === 'string' ? [b.text] : []))
              .join('\n')
          : ''
    if (text) rows.push({ id: `m${rows.length}`, role: m.role, text, streaming: false })
  }
  for (const m of view.messages) append(m)
  const partial = new Map<number, string>()
  for (const e of view.pending) {
    if (e.type === 'message_start') partial.clear()
    else if (e.type === 'message_end') {
      partial.clear()
      append(e.message)
    } else if (e.type === 'message_update') {
      const d = e.assistantMessageEvent
      if (d?.type === 'text_delta' && typeof d.delta === 'string')
        partial.set(d.contentIndex, (partial.get(d.contentIndex) ?? '') + d.delta)
      else if (d?.type === 'text_end' && typeof d.content === 'string')
        partial.set(d.contentIndex, d.content)
    }
  }
  const text = [...partial.entries()]
    .sort(([a], [b]) => a - b)
    .map(([, s]) => s)
    .join('\n')
  if (text) rows.push({ id: `m${rows.length}`, role: 'assistant', text, streaming: true })
  return rows
}
