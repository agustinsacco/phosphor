// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { useChatStore } from '@/stores/chat'
import type { AssistantItem, ChatItem } from './chatItems'
import * as subagentRuns from './subagentRuns'
import * as toolSummaries from './tools/toolSummaries'
import { useLaneWorkBadge } from './workBadge'

/* On a long lane with a running subagent, prose deltas change nothing the Subagents badge
 * reads: they run no work projection, parse no tool arguments and re-render no badge. */

vi.mock('./subagentRuns', async (original) => {
  const actual = await original<typeof subagentRuns>()
  return { ...actual, parseFleetWidget: vi.fn(actual.parseFleetWidget) }
})
vi.mock('./tools/toolSummaries', async (original) => {
  const actual = await original<typeof toolSummaries>()
  return { ...actual, tryParseArgs: vi.fn(actual.tryParseArgs) }
})

const id = 'long-lane'
const turn = (n: number): ChatItem[] => [
  { id: `u${n}`, kind: 'user', text: `Prompt ${n}` } as ChatItem,
  {
    id: `a${n}`,
    kind: 'assistant',
    streaming: false,
    timestamp: n,
    blocks: [{ type: 'text', index: 0, text: `Answer ${n}`, closed: true }],
  } as ChatItem,
]

it('a prose delta runs no projection, parses no tool and re-renders no badge', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const started = Date.now()
  const tail: AssistantItem = {
    id: 'tail',
    kind: 'assistant',
    streaming: true,
    timestamp: started,
    blocks: [
      { type: 'tool', index: 0, toolCallId: 'sub' } as AssistantItem['blocks'][number],
      { type: 'text', index: 1, text: '', closed: false },
    ],
  }
  useChatStore.getState().ensure(id)
  useChatStore.setState((s) => ({
    sessions: {
      ...s.sessions,
      [id]: {
        ...s.sessions[id]!,
        isStreaming: true,
        agentStartedAt: started,
        items: [...Array.from({ length: 300 }, (_, n) => turn(n)).flat(), tail],
        tools: {
          sub: {
            toolCallId: 'sub',
            toolName: 'subagent',
            argsText: JSON.stringify({ agent: 'worker', task: 'Review' }),
            status: 'running',
            output: null,
            startedAt: started,
          },
        },
      },
    },
  }))
  let renders = 0
  const Badge = () => {
    renders++
    return <p>{useLaneWorkBadge(id).count}</p>
  }
  const el = document.createElement('div')
  const root = createRoot(el)
  try {
    await act(async () => root.render(<Badge />))
    expect(el.textContent).toBe('1')
    renders = 0
    vi.mocked(subagentRuns.parseFleetWidget).mockClear()
    vi.mocked(toolSummaries.tryParseArgs).mockClear()
    for (let n = 0; n < 50; n++)
      act(() =>
        useChatStore.setState((s) => {
          const chat = s.sessions[id]!
          const last = chat.items.at(-1) as AssistantItem
          const text = { type: 'text' as const, index: 1, text: `x`.repeat(n), closed: false }
          const items = [...chat.items.slice(0, -1), { ...last, blocks: [last.blocks[0]!, text] }]
          return { sessions: { ...s.sessions, [id]: { ...chat, items } } }
        }),
      )
    expect(subagentRuns.parseFleetWidget).not.toHaveBeenCalled()
    expect(toolSummaries.tryParseArgs).not.toHaveBeenCalled()
    expect(renders).toBe(0)
  } finally {
    act(() => root.unmount())
    useChatStore.setState({ sessions: {} })
    vi.unstubAllGlobals()
  }
})
