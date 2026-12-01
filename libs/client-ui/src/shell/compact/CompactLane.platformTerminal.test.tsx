// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { MOCK_HOST_ID, mockRemoteHosts, mockRemoteInfo } from '@/dev/mockRemoteLanes'
import { NavigationProvider } from '@/navigation/Navigation'
import type { LanePane } from '@/navigation/location'
import {
  COMPACT_PLATFORM,
  EXPO_PLATFORM,
  EXPO_WIDE_PLATFORM,
  PlatformProvider,
  WIDE_BROWSER_PLATFORM,
  type Platform,
} from '@/platform/Platform'
import { useRemoteLanesStore } from '@/stores/remoteLanes'
import { useSessionsStore } from '@/stores/sessions'
import { CompactLane } from './CompactLane'
import { CompactLaneHeader } from './CompactLaneHeader'

/* A platform without `terminal` offers no Terminal pane and never mounts one, even on a
 * Host that grants terminals to this device. */

vi.mock('@/features/chat/ChatView', () => ({ ChatView: () => <p>transcript</p> }))
vi.mock('@/features/terminal/TerminalPane', () => ({ TerminalPane: () => <p>PHX shell</p> }))
vi.mock('@/stores/remoteLanes', async (original) => ({
  ...(await original<object>()),
  openRemoteLane: vi.fn(async () => true),
}))

afterEach(() => {
  document.body.innerHTML = ''
  useRemoteLanesStore.setState({ hosts: {}, snapshotStatus: 'idle', filter: 'local' })
  useSessionsStore.setState({ live: {} })
  vi.unstubAllGlobals()
})

const lane = { hostId: MOCK_HOST_ID, laneId: mockRemoteInfo.laneId! }

async function draw(platform: Platform, pane: LanePane) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('phosphor', { invoke: vi.fn().mockResolvedValue(undefined) })
  const hosts = structuredClone(mockRemoteHosts)
  hosts[MOCK_HOST_ID]!.capabilities.push('terminal')
  hosts[MOCK_HOST_ID]!.lanes[0]!.control.controller = {
    self: true,
    label: 'This phone',
    connected: true,
  }
  useRemoteLanesStore.setState({ hosts, snapshotStatus: 'ready', filter: MOCK_HOST_ID })
  useSessionsStore.setState({
    live: {
      [mockRemoteInfo.sessionId]: { ...mockRemoteInfo, phosphorId: mockRemoteInfo.sessionId },
    },
  })
  const el = document.createElement('div')
  document.body.append(el)
  const root = createRoot(el)
  const location = { to: 'lane' as const, lane, pane }
  await act(async () =>
    root.render(
      <PlatformProvider value={platform}>
        <NavigationProvider value={{ location, navigate: () => {} }}>
          <CompactLaneHeader location={location} />
          <CompactLane location={location} navigate={() => {}} />
        </NavigationProvider>
      </PlatformProvider>,
    ),
  )
  return { el, unmount: () => act(() => root.unmount()) }
}

const paneNames = (): string[] => {
  const menu = [...document.querySelectorAll('button')].find((b) =>
    /^Lane menu/.test(b.getAttribute('aria-label') ?? ''),
  )
  if (menu) act(() => menu.click())
  return [...document.querySelectorAll('nav[aria-label="Lane panes"] button')].map(
    (b) => b.textContent ?? '',
  )
}

it.each([
  ['EXPO_PLATFORM', EXPO_PLATFORM],
  ['EXPO_WIDE_PLATFORM', EXPO_WIDE_PLATFORM],
])('%s lists no Terminal pane and refuses a direct Terminal route', async (_, platform) => {
  const { el, unmount } = await draw(platform, 'terminal')
  try {
    await vi.waitFor(() => expect(el.textContent).toContain('Terminals are not available here.'))
    expect(el.textContent).not.toContain('PHX shell')
    expect(paneNames().some((name) => name.startsWith('Terminal'))).toBe(false)
  } finally {
    unmount()
  }
})

it.each([
  ['COMPACT_PLATFORM', COMPACT_PLATFORM],
  ['WIDE_BROWSER_PLATFORM', WIDE_BROWSER_PLATFORM],
])('%s keeps the Terminal pane', async (_, platform) => {
  const { el, unmount } = await draw(platform, 'terminal')
  try {
    await vi.waitFor(() => expect(el.textContent).toContain('PHX shell'))
    expect(paneNames().some((name) => name.startsWith('Terminal'))).toBe(true)
  } finally {
    unmount()
  }
})
