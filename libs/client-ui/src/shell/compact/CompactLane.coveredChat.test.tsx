// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { MOCK_HOST_ID, mockRemoteHosts, mockRemoteInfo } from '@/dev/mockRemoteLanes'
import type { LanePane } from '@/navigation/location'
import { COMPACT_PLATFORM, PlatformProvider } from '@/platform/Platform'
import { useChatStore } from '@/stores/chat'
import { useRemoteLanesStore } from '@/stores/remoteLanes'
import { useSessionsStore } from '@/stores/sessions'
import { CompactLane } from './CompactLane'

/* Chat stays mounted under another pane for its reading position, but nothing it
 * portals (the composer's menus) can outlive the switch, and its transcript is told. */

const transcript = vi.hoisted(() => ({ covered: [] as unknown[] }))
vi.mock('@/features/chat/MessageList', () => ({
  MessageList: (props: Record<string, unknown>) => {
    transcript.covered.push(props.covered)
    return <p>PHX transcript</p>
  },
}))
vi.mock('@/features/chat/Composer', () => ({ Composer: () => <p>PHX composer</p> }))
vi.mock('@/features/files/LaneChangesPane', () => ({ LaneChangesPane: () => <p>PHX changes</p> }))
vi.mock('@/stores/remoteLanes', async (original) => ({
  ...(await original<object>()),
  openRemoteLane: vi.fn(async () => true),
}))

afterEach(() => {
  transcript.covered = []
  document.body.innerHTML = ''
  useRemoteLanesStore.setState({ hosts: {}, snapshotStatus: 'idle', filter: 'local' })
  useSessionsStore.setState({ live: {} })
  useChatStore.setState({ sessions: {} })
  vi.unstubAllGlobals()
})

function arrange(): void {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const hosts = structuredClone(mockRemoteHosts)
  hosts[MOCK_HOST_ID]!.lanes[0]!.control.controller = { self: true, label: 'Me', connected: true }
  useRemoteLanesStore.setState({ hosts, snapshotStatus: 'ready', filter: MOCK_HOST_ID })
  useSessionsStore.setState({
    live: {
      [mockRemoteInfo.sessionId]: { ...mockRemoteInfo, phosphorId: mockRemoteInfo.sessionId },
    },
  })
  useChatStore.getState().ensure(mockRemoteInfo.sessionId)
}

function mount() {
  const el = document.createElement('div')
  document.body.append(el)
  const root = createRoot(el)
  const lane = { hostId: MOCK_HOST_ID, laneId: mockRemoteInfo.laneId! }
  const show = (pane: LanePane) =>
    act(async () =>
      root.render(
        <PlatformProvider value={COMPACT_PLATFORM}>
          <CompactLane location={{ to: 'lane', lane, pane }} navigate={() => {}} />
        </PlatformProvider>,
      ),
    )
  return { el, root, show }
}

it('unmounts the composer and covers the transcript while another pane shows', async () => {
  arrange()
  const { el, root, show } = mount()
  try {
    await show('chat')
    expect(el.textContent).toContain('PHX composer')
    expect(transcript.covered.at(-1)).toBe(false)
    await show('changes')
    await vi.waitFor(() => expect(el.textContent).toContain('PHX changes'))
    expect(el.textContent).toContain('PHX transcript')
    expect(el.textContent).not.toContain('PHX composer')
    expect(transcript.covered.at(-1)).toBe(true)
    await show('chat')
    expect(el.textContent).toContain('PHX composer')
    expect(transcript.covered.at(-1)).toBe(false)
  } finally {
    act(() => root.unmount())
  }
})

it('mounts no transcript on a pane opened directly, then keeps Chat once it was shown', async () => {
  arrange()
  const { el, root, show } = mount()
  try {
    await show('changes')
    await vi.waitFor(() => expect(el.textContent).toContain('PHX changes'))
    expect(el.textContent).not.toContain('PHX transcript')
    expect(transcript.covered).toEqual([])
    await show('chat')
    expect(el.textContent).toContain('PHX transcript')
    await show('changes')
    await vi.waitFor(() => expect(el.textContent).toContain('PHX changes'))
    expect(el.textContent).toContain('PHX transcript')
    expect(transcript.covered.at(-1)).toBe(true)
  } finally {
    act(() => root.unmount())
  }
})
