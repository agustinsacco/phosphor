import type { AgentMessage, AssistantMessageEvent } from '@phosphor/shared/rpc'
import type { MobileLaneView } from '../data/lane-view'
import type { TranscriptRow } from '../ui/model'
const text = (content: unknown): string =>
  typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? content
          .map((b) =>
            b?.type === 'text' && typeof b.text === 'string'
              ? b.text
              : b?.type === 'image'
                ? '[Image]'
                : '',
          )
          .filter(Boolean)
          .join('\n')
      : ''
export function transcriptRows(view: MobileLaneView['projection']): TranscriptRow[] {
  if (!view) return []
  const rows = new Map<string, TranscriptRow>()
  let seq = 0
  function put(row: TranscriptRow) {
    rows.set(row.id, row)
  }
  function message(m: AgentMessage) {
    const id = `m:${seq++}`
    if (m.role === 'user') put({ id, role: 'user', text: text(m.content) })
    else if (m.role === 'assistant' && Array.isArray(m.content))
      m.content.forEach((b, i) => {
        const key = `${id}:${i}`
        if (b.type === 'text') put({ id: key, role: 'assistant', text: b.text })
        if (b.type === 'thinking')
          put({
            id: key,
            role: 'thinking',
            title: 'Thinking',
            text: '',
            detail: b.thinking || undefined,
          })
        if (b.type === 'toolCall')
          put({
            id: `tool:${b.id}`,
            role: 'tool',
            title: b.name,
            text: '',
            detail: JSON.stringify(b.arguments),
          })
      })
    else if (m.role === 'toolResult')
      put({
        id: `tool:${m.toolCallId}`,
        role: 'tool',
        title: m.toolName,
        status: m.isError ? 'Failed' : 'Result',
        text: '',
        detail: text(m.content),
      })
    else if (m.role === 'bashExecution')
      put({ id, role: 'tool', title: 'Shell', text: m.command, detail: m.output })
    else if (m.role === 'compactionSummary' || m.role === 'branchSummary')
      put({ id, role: 'system', title: 'Summary', text: m.summary })
    else if (
      (m.role === 'custom' || m.role === 'customMessage') &&
      m.display !== false &&
      text(m.content)
    )
      put({ id, role: 'system', text: text(m.content) })
  }
  const partial = new Set<string>()
  function delta(d: AssistantMessageEvent) {
    if (!('contentIndex' in d)) return
    const id = `m:${seq}:${d.contentIndex}`
    partial.add(id)
    if (d.type === 'text_delta' || d.type === 'thinking_delta')
      put({
        id,
        role: d.type === 'text_delta' ? 'assistant' : 'thinking',
        text: (rows.get(id)?.text ?? '') + d.delta,
      })
    if (d.type === 'toolcall_start')
      put({ id, role: 'tool', title: d.toolName ?? 'Tool', text: '' })
  }
  for (const m of view.messages) message(m)
  for (const e of view.pending) {
    if (e.type === 'message_update') delta(e.assistantMessageEvent)
    else if (e.type === 'message_end') {
      for (const id of partial) rows.delete(id)
      partial.clear()
      message(e.message)
    } else if (
      e.type === 'tool_execution_start' ||
      e.type === 'tool_execution_update' ||
      e.type === 'tool_execution_end'
    )
      put({
        id: `tool:${e.toolCallId}`,
        role: 'tool',
        title: e.toolName,
        text: '',
        status: e.type === 'tool_execution_end' ? (e.isError ? 'Failed' : 'Result') : 'Running',
        detail:
          e.type === 'tool_execution_start'
            ? JSON.stringify(e.args)
            : text((e.type === 'tool_execution_update' ? e.partialResult : e.result)?.content),
      })
    else if (e.type === 'queue_update') {
      for (const [name, items] of [
        ['Steering', e.steering],
        ['Follow-up', e.followUp],
      ] as const) {
        const id = `queue:${name}`
        if (items.length) put({ id, role: 'system', title: name, text: items.join('\n') })
        else rows.delete(id)
      }
    }
  }
  return [...rows.values()]
}
