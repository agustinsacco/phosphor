// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { useChatStore } from '@/stores/chat'
import type { CustomItem, ToolState } from './chatItems'
import { MessageItemView } from './MessageItem'

/* A subagent notice reads the tools its transcript hands it (held while another pane
 * covers Chat), so a tool update reaches it only through that transcript. */

vi.hoisted(() => {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: () => ({ matches: false, addEventListener: () => {} }),
  })
})
const notices = vi.hoisted(() => ({ renders: 0 }))
vi.mock('./items/SubagentNotice', () => ({
  SubagentNoticeItem: () => {
    notices.renders++
    return <p>PHX notice</p>
  },
}))

it('a store tool update does not re-render a notice its transcript holds', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const id = 'notice-lane'
  useChatStore.getState().ensure(id)
  const item: CustomItem = {
    id: 'n',
    kind: 'custom',
    customType: 'subagent-notify',
    text: 'Done',
    inContext: true,
  }
  const held: Record<string, ToolState> = {}
  const el = document.createElement('div')
  const root = createRoot(el)
  try {
    await act(async () =>
      root.render(
        <MessageItemView
          row={{ kind: 'item', id: 'n', item }}
          tools={held}
          hideThinking={false}
          sessionId={id}
          activityActive={false}
        />,
      ),
    )
    expect(el.textContent).toBe('PHX notice')
    notices.renders = 0
    await act(async () =>
      useChatStore.setState((s) => ({
        sessions: {
          ...s.sessions,
          [id]: {
            ...s.sessions[id]!,
            tools: {
              t: {
                toolCallId: 't',
                toolName: 'bash',
                argsText: '',
                status: 'running',
                output: null,
              },
            },
          },
        },
      })),
    )
    expect(notices.renders).toBe(0)
  } finally {
    act(() => root.unmount())
    useChatStore.setState({ sessions: {} })
    vi.unstubAllGlobals()
  }
})
