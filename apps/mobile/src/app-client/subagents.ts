import { subagentEvidence } from '@phosphor/shared/subagent-evidence'
import type { MobileClient } from '../data/mobile-client'
import type { Lane } from '../ui/model'

export async function recordedSubagents(client: MobileClient, hostId: string, laneId: string) {
  const { entries, leafId } = await client.lane(hostId, laneId).subagents()
  // These are recorded events, not evidence that an agent is running now.
  return subagentEvidence(entries, leafId).entries.map((e) => ({
    id: `record:${e.id}`,
    title: typeof e.customType === 'string' ? e.customType : 'Recorded subagent event',
    status: 'History',
    detail: JSON.stringify(e.message ?? e.content ?? e.data ?? e, null, 2).slice(0, 64000),
  }))
}
export function inspectRun(
  client: MobileClient,
  hostId: string,
  laneId: string,
  runId: string,
  requestId: string,
  signal: AbortSignal,
): Promise<string> {
  const a = client.lane(hostId, laneId),
    prefix = 'PI_SUBAGENT_INSPECT_JSON:'
  return new Promise((resolve, reject) => {
    const cancel = () => finish(),
      timer = setTimeout(cancel, 10000)
    const off = client.subscribe(() => {
      const view = client.getSnapshot().lane
      if (view?.hostId !== hostId || view.laneId !== laneId) return finish()
      const widget = view.projection?.ui.find(
        (v) => v.method === 'setWidget' && v.widgetKey === 'subagent-inspect',
      )
      const line = widget?.method === 'setWidget' ? widget.widgetLines?.[0] : undefined
      if (!line?.startsWith(prefix) || line.length > 70000) return
      try {
        const r = JSON.parse(line.slice(prefix.length))
        if (r?.requestId !== requestId) return
        if (
          r.kind !== 'pi-subagents.inspect-reply' ||
          r.version !== 1 ||
          r.asyncId !== runId ||
          r.childId !== undefined ||
          r.error
        )
          return finish()
        finish(
          [
            r.task,
            r.finalOutput,
            ...(Array.isArray(r.messages)
              ? r.messages.slice(0, 200).map((m: { text?: unknown }) => m?.text)
              : []),
          ]
            .filter((t) => typeof t === 'string')
            .join('\n')
            .slice(0, 64000),
        )
      } catch {
        finish()
      }
    })
    function finish(text?: string) {
      clearTimeout(timer)
      off()
      signal.removeEventListener('abort', cancel)
      if (text !== undefined) resolve(text)
      else reject(new Error('Inspection unavailable.'))
    }
    if (signal.aborted) return finish()
    signal.addEventListener('abort', cancel)
    void a.inspectSubagent({ runId, requestId }).catch(cancel)
  })
}
export function mergeAgents(
  lane: Lane,
  history: Lane['subagents'],
  selected: string | undefined,
  inspection: string | undefined,
) {
  lane.subagents = [
    ...(lane.subagents ?? []).map((a) =>
      a.id === selected && inspection !== undefined ? { ...a, detail: inspection } : a,
    ),
    ...(history ?? []),
  ]
}
