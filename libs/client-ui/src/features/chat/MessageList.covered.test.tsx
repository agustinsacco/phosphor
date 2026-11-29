// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { useChatStore } from '@/stores/chat'
import { MessageList } from './MessageList'
import * as transcriptRows from './items/transcriptRows'

/* A transcript another pane covers does no work per token; uncovered, it catches up. */

vi.hoisted(() => {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: () => ({ matches: false, addEventListener: () => {} }),
  })
})
vi.mock('./items/transcriptRows', async (original) => {
  const actual = await original<typeof transcriptRows>()
  return { ...actual, buildTranscriptRows: vi.fn(actual.buildTranscriptRows) }
})

const List = MessageList as React.ComponentType<{ sessionId: string; covered?: boolean }>

it('builds no rows for deltas while covered and catches up when shown', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  const id = 'covered-lane'
  const chat = useChatStore.getState()
  chat.ensure(id)
  chat.addUserMessage(id, 'First prompt')
  const builds = vi.mocked(transcriptRows.buildTranscriptRows)
  const el = document.createElement('div')
  const root = createRoot(el)
  const delta = (text: string) =>
    act(() => {
      useChatStore.getState().addUserMessage(id, text)
    })
  try {
    await act(async () => root.render(<List sessionId={id} />))
    await act(async () => root.render(<List sessionId={id} covered />))
    builds.mockClear()
    delta('Second prompt')
    delta('Third prompt')
    expect(builds).not.toHaveBeenCalled()
    await act(async () => root.render(<List sessionId={id} />))
    expect(builds).toHaveBeenCalledTimes(1)
    expect(builds.mock.calls[0]![0].filter((item) => item.kind === 'user')).toHaveLength(3)
  } finally {
    act(() => root.unmount())
    useChatStore.setState({ sessions: {} })
    vi.unstubAllGlobals()
  }
})
