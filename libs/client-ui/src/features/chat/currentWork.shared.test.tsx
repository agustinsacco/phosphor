// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { useChatStore } from '@/stores/chat'
import { useCurrentWork } from './currentWork'

/* Every consumer of one lane's work (the composer's indicator, the Subagents badge, the
 * lane row) shares one projection per state: a text delta walks the history once. */

it('hands every consumer the same projection for the same state', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const id = 'shared-work'
  useChatStore.getState().ensure(id)
  useChatStore.getState().addUserMessage(id, 'First prompt')
  const seen: { a: unknown[]; b: unknown[] } = { a: [], b: [] }
  const Probe = ({ into }: { into: unknown[] }) => {
    into.push(useCurrentWork(id))
    return null
  }
  const el = document.createElement('div')
  const root = createRoot(el)
  try {
    await act(async () =>
      root.render(
        <>
          <Probe into={seen.a} />
          <Probe into={seen.b} />
        </>,
      ),
    )
    await act(async () => {
      useChatStore.getState().addUserMessage(id, 'Second prompt')
    })
    expect(seen.a.length).toBeGreaterThan(1)
    expect(seen.a.at(-1)).toBe(seen.b.at(-1))
    expect(seen.a.at(-1)).not.toBe(seen.a[0])
  } finally {
    act(() => root.unmount())
    useChatStore.setState({ sessions: {} })
    vi.unstubAllGlobals()
  }
})
