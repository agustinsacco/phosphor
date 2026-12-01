// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mockRemoteHosts, mockRemoteInfo, MOCK_HOST_ID } from '@/dev/mockRemoteLanes'
import { TopBar } from '@/app/TopBar'
import { RemoteLanes } from '@/features/sessions/RemoteLanes'
import { NavigationProvider } from '@/navigation/Navigation'
import type { Location } from '@/navigation/location'
import { BrowserShell } from '@/shell/compact/BrowserShell'
import { CompactLaneHeader } from '@/shell/compact/CompactLaneHeader'
import { useChatStore } from '@/stores/chat'
import { useMachinesStore } from '@/stores/machines'
import { usePromptStore } from '@/stores/prompt'
import { useRemoteLanesStore } from '@/stores/remoteLanes'
import { useSessionsStore } from '@/stores/sessions'
import type { HostLaneView } from '@shared/ipc'
import {
  COMPACT_PLATFORM,
  DESKTOP_PLATFORM,
  PlatformProvider,
  WIDE_BROWSER_PLATFORM,
  type Platform,
} from './Platform'

vi.hoisted(() => {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: () => ({ matches: false, addEventListener: () => {} }),
  })
})
vi.mock('@/features/chat/SessionMenu', () => ({ SessionMenu: () => null }))
vi.mock('@/shell/compact/CompactLane', () => ({ CompactLane: () => null }))
vi.mock('@/shell/compact/CompactNew', () => ({ CompactNew: () => null }))
vi.mock('@/shell/compact/CompactSettings', () => ({ CompactSettings: () => null }))
vi.mock('@/shell/compact/BrowserNavigation', () => ({ BrowserNavigation: () => null }))

/* One Host lane title precedence on every surface: the row's (`useRemoteLaneTitle`). */

const HOST_LANE = mockRemoteInfo.sessionId
const location: Extract<Location, { to: 'lane' }> = {
  to: 'lane',
  lane: { hostId: MOCK_HOST_ID, laneId: mockRemoteInfo.laneId! },
}
let root: Root
let el: HTMLDivElement

function render(platform: Platform, node: React.ReactNode, at: Location = location): void {
  act(() =>
    root.render(
      <NavigationProvider value={{ location: at, navigate: vi.fn() }}>
        <PlatformProvider value={platform}>{node}</PlatformProvider>
      </NavigationProvider>,
    ),
  )
}
function hostTitles(): string[] {
  render(COMPACT_PLATFORM, <RemoteLanes />, { to: 'lanes' })
  const row = el.querySelector('[data-testid=remote-session-row]')?.getAttribute('aria-label')
  render(COMPACT_PLATFORM, <CompactLaneHeader location={location} />)
  const phone = el.querySelector('.compact-lane-title-text span')?.textContent
  render(WIDE_BROWSER_PLATFORM, <BrowserShell pending={false} />)
  const wide = el.querySelector('header .browser-lane-heading strong')?.textContent
  render(DESKTOP_PLATFORM, <TopBar workspacePath={mockRemoteInfo.workspacePath} />)
  const desktop = el.querySelector('header .text-lg')?.textContent
  return [row ?? '', phone ?? '', wide ?? '', desktop ?? '']
}
function lane(change: Partial<HostLaneView>): void {
  const hosts = structuredClone(mockRemoteHosts)
  hosts[MOCK_HOST_ID]!.lanes[0] = { ...hosts[MOCK_HOST_ID]!.lanes[0]!, ...change }
  act(() => useRemoteLanesStore.setState({ hosts, filter: MOCK_HOST_ID, snapshotStatus: 'ready' }))
}
function named(sessionName: string): void {
  act(() =>
    useChatStore.getState().setMeta(HOST_LANE, {
      sessionId: HOST_LANE,
      sessionName,
      isStreaming: false,
      isCompacting: false,
      thinkingLevel: 'off',
      steeringMode: 'all',
      followUpMode: 'all',
      autoCompactionEnabled: true,
      messageCount: 1,
      pendingMessageCount: 0,
    }),
  )
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('phosphor', {
    invoke: vi.fn().mockResolvedValue(undefined),
    piCommand: vi.fn(),
    on: vi.fn(() => () => {}),
  })
  useMachinesStore.setState({ remoteEnabled: true, loading: false, error: null, machines: [] })
  useSessionsStore.setState({
    activeSessionId: HOST_LANE,
    live: { [HOST_LANE]: { ...mockRemoteInfo, phosphorId: HOST_LANE } },
    pinned: [],
    laneMarkers: {},
    bulkDelete: null,
  })
  useChatStore.setState({ sessions: {} })
  useChatStore.getState().ensure(HOST_LANE)
  lane({})
  el = document.createElement('div')
  document.body.append(el)
  root = createRoot(el)
})
afterEach(() => {
  act(() => root.unmount())
  el.remove()
  vi.unstubAllGlobals()
})

it('shows a live rename in the phone and wide lane headers, as on the row', () => {
  named('Renamed live')
  expect(hostTitles()).toEqual(Array(4).fill('Renamed live'))
})

it("prefers the Host's title over the first prompt in Desktop's top bar, as on the row", () => {
  act(() => {
    useChatStore.getState().addUserMessage(HOST_LANE, 'First visible prompt')
  })
  expect(hostTitles()).toEqual(Array(4).fill('Remote demo lane'))
})

it("ignores a stopped Host lane's stale live name on every surface", () => {
  named('Stale live name')
  lane({ activity: 'stopped' })
  expect(hostTitles()).toEqual(Array(4).fill('Remote demo lane'))
})

it('a Host lane really titled "Untitled lane" keeps that title on every surface', () => {
  lane({ title: 'Untitled lane' })
  expect(hostTitles()).toEqual(Array(4).fill('Untitled lane'))
})

it('a Host lane nothing names reads as each surface’s own placeholder', () => {
  lane({ title: null })
  expect(hostTitles()).toEqual(['Untitled lane', 'Untitled lane', 'Untitled lane', 'New session'])
})

it('renaming a Host lane really titled "Untitled lane" starts from that title', () => {
  lane({
    title: 'Untitled lane',
    control: { fence: 1, controller: { label: 'You', connected: true, self: true } },
  })
  render(COMPACT_PLATFORM, <CompactLaneHeader location={location} />)
  act(() => el.querySelector<HTMLButtonElement>('[aria-label="Lane menu, Untitled lane"]')!.click())
  const rename = [...document.querySelectorAll<HTMLElement>('[role="menuitem"], button')].find(
    (node) => node.textContent?.startsWith('Rename'),
  )
  act(() => rename!.click())
  expect(usePromptStore.getState().requests.at(-1)?.initialValue).toBe('Untitled lane')
})
