// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { TopBar } from './TopBar'
import { useSessionsStore } from '@/stores/sessions'
import { useChatStore } from '@/stores/chat'
import { useRemoteLanesStore } from '@/stores/remoteLanes'
import { MOCK_HOST_ID, mockRemoteHosts, mockRemoteInfo } from '@/dev/mockRemoteLanes'

/* Desktop's top bar names a Host lane with nothing to name it as any new session. */

vi.hoisted(() => {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: () => ({ matches: false, addEventListener: () => {} }),
  })
})
vi.mock('@/features/worktrees/BranchControl', () => ({ BranchControl: () => null }))
vi.mock('@/features/chat/SessionMenu', () => ({ SessionMenu: () => null }))
vi.mock('@/features/sessions/LaneLinks', () => ({ LaneLinks: () => null }))

it('a Host lane with no session name, Host title or first prompt reads "New session"', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('phosphor', { invoke: vi.fn().mockResolvedValue(undefined) })
  const id = mockRemoteInfo.sessionId
  const hosts = structuredClone(mockRemoteHosts)
  const host = hosts[MOCK_HOST_ID]!
  host.lanes = host.lanes.map((lane) =>
    lane.laneId === mockRemoteInfo.laneId ? { ...lane, title: '' } : lane,
  )
  useSessionsStore.setState({
    activeSessionId: id,
    live: { [id]: { ...mockRemoteInfo, phosphorId: id } },
  })
  useRemoteLanesStore.setState({ hosts })
  useChatStore.setState({ sessions: {} })
  useChatStore.getState().ensure(id)
  const container = document.createElement('div')
  const root = createRoot(container)
  try {
    await act(async () => root.render(<TopBar workspacePath="/w" />))
    expect(container.textContent).toContain('New session')
    expect(container.textContent).not.toContain('Untitled lane')
  } finally {
    act(() => root.unmount())
    vi.unstubAllGlobals()
  }
})
