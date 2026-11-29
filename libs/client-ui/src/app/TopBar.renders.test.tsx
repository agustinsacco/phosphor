// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { TopBar } from './TopBar'
import { useSessionsStore } from '@/stores/sessions'
import { useChatStore } from '@/stores/chat'
import { useRemoteLanesStore } from '@/stores/remoteLanes'
import { mockRemoteHosts, mockRemoteInfo } from '@/dev/mockRemoteLanes'

/* A streaming delta that changes neither title input does not re-render the title bar. */

const renders = vi.hoisted(() => ({ count: 0 }))
vi.hoisted(() => {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: () => ({ matches: false, addEventListener: () => {} }),
  })
})
vi.mock('@/features/worktrees/BranchControl', () => ({ BranchControl: () => null }))
vi.mock('@/features/chat/SessionMenu', () => ({ SessionMenu: () => null }))
vi.mock('@/features/sessions/LaneLinks', () => ({
  LaneLinks: () => {
    renders.count++
    return null
  },
}))

it.each([
  ['a Host lane', mockRemoteInfo.sessionId],
  ["This Mac's lane", 'mac'],
])('does not re-render the title for a delta on %s', async (_, id) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('phosphor', { invoke: vi.fn().mockResolvedValue(undefined) })
  useSessionsStore.setState({
    activeSessionId: id,
    live: {
      mac: { phosphorId: 'mac', workspacePath: '/mac' },
      [mockRemoteInfo.sessionId]: { ...mockRemoteInfo, phosphorId: mockRemoteInfo.sessionId },
    },
  })
  useRemoteLanesStore.setState({ hosts: structuredClone(mockRemoteHosts) })
  useChatStore.setState({ sessions: {} })
  useChatStore.getState().ensure(id)
  useChatStore.getState().addUserMessage(id, 'First prompt')
  const container = document.createElement('div')
  const root = createRoot(container)
  try {
    await act(async () => root.render(<TopBar workspacePath="/w" />))
    renders.count = 0
    // The reducer replaces a session's state on every text delta.
    await act(async () =>
      useChatStore.setState((s) => ({ sessions: { ...s.sessions, [id]: { ...s.sessions[id]! } } })),
    )
    expect(renders.count).toBe(0)
  } finally {
    act(() => root.unmount())
    vi.unstubAllGlobals()
  }
})

it("does not look up a Host lane's first prompt while its Host title names it", async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('phosphor', { invoke: vi.fn().mockResolvedValue(undefined) })
  const id = mockRemoteInfo.sessionId
  useSessionsStore.setState({
    activeSessionId: id,
    live: { [id]: { ...mockRemoteInfo, phosphorId: id } },
  })
  useRemoteLanesStore.setState({ hosts: structuredClone(mockRemoteHosts) })
  useChatStore.setState({ sessions: {} })
  useChatStore.getState().ensure(id)
  useChatStore.getState().addUserMessage(id, 'First prompt')
  const find = vi.fn(Array.prototype.find)
  const container = document.createElement('div')
  const root = createRoot(container)
  try {
    await act(async () => root.render(<TopBar workspacePath="/w" />))
    expect(container.textContent).toContain('Remote demo lane')
    await act(async () =>
      useChatStore.setState((s) => {
        const items = [...s.sessions[id]!.items]
        Object.defineProperty(items, 'find', { value: find })
        return { sessions: { ...s.sessions, [id]: { ...s.sessions[id]!, items } } }
      }),
    )
    expect(find).not.toHaveBeenCalled()
  } finally {
    act(() => root.unmount())
    vi.unstubAllGlobals()
  }
})
