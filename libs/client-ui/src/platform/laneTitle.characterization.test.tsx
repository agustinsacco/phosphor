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
vi.mock('@/features/worktrees/BranchControl', () => ({ BranchControl: () => null }))
vi.mock('@/features/chat/SessionMenu', () => ({ SessionMenu: () => null }))
vi.mock('@/shell/compact/CompactLane', () => ({ CompactLane: () => null }))
vi.mock('@/shell/compact/CompactNew', () => ({ CompactNew: () => null }))
vi.mock('@/shell/compact/CompactSettings', () => ({ CompactSettings: () => null }))
vi.mock('@/shell/compact/BrowserNavigation', () => ({ BrowserNavigation: () => null }))

/*
 * What each surface calls a lane. Desktop's top bar names This Mac's lanes by
 * pi's explicit name, then the first prompt. A Host lane's row is the reference
 * for Host lanes: the live name unless the lane stopped or failed, then the
 * Host's title, then the first prompt.
 */

const LOCAL = 'local-lane'
const HOST_LANE = mockRemoteInfo.sessionId
const LANE = mockRemoteInfo.laneId!
const location: Extract<Location, { to: 'lane' }> = {
  to: 'lane',
  lane: { hostId: MOCK_HOST_ID, laneId: LANE },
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
function topBarTitle(sessionId: string): string {
  act(() => useSessionsStore.setState({ activeSessionId: sessionId }))
  render(DESKTOP_PLATFORM, <TopBar workspacePath="/w" />, { to: 'lanes' })
  return el.querySelector('header .text-lg')?.textContent ?? ''
}
/** The Host lane's title on the row, the phone header, the wide header and Desktop's top bar. */
function hostTitles(): Record<string, string> {
  render(COMPACT_PLATFORM, <RemoteLanes />, { to: 'lanes' })
  const row = el.querySelector('[data-testid=remote-session-row]')?.getAttribute('aria-label') ?? ''
  render(COMPACT_PLATFORM, <CompactLaneHeader location={location} />)
  const phone = el.querySelector('.compact-lane-title-text span')?.textContent ?? ''
  render(WIDE_BROWSER_PLATFORM, <BrowserShell pending={false} />)
  const wide = el.querySelector('header .browser-lane-heading strong')?.textContent ?? ''
  return { row, phone, wide, desktop: topBarTitle(HOST_LANE) }
}
function lane(change: Partial<HostLaneView>): void {
  const hosts = structuredClone(mockRemoteHosts)
  hosts[MOCK_HOST_ID]!.lanes[0] = { ...hosts[MOCK_HOST_ID]!.lanes[0]!, ...change }
  act(() => useRemoteLanesStore.setState({ hosts, filter: MOCK_HOST_ID, snapshotStatus: 'ready' }))
}
function named(sessionId: string, sessionName: string | undefined): void {
  act(() =>
    useChatStore.getState().setMeta(sessionId, {
      sessionId,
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
const prompt = (sessionId: string, text: string): void =>
  act(() => {
    useChatStore.getState().addUserMessage(sessionId, text)
  })

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('phosphor', {
    invoke: vi.fn().mockResolvedValue(undefined),
    piCommand: vi.fn(),
    on: vi.fn(() => () => {}),
  })
  useMachinesStore.setState({ remoteEnabled: true, loading: false, error: null, machines: [] })
  useSessionsStore.setState({
    live: {
      [LOCAL]: { phosphorId: LOCAL, workspacePath: '/w' },
      [HOST_LANE]: { ...mockRemoteInfo, phosphorId: HOST_LANE },
    },
    pinned: [],
    laneMarkers: {},
    bulkDelete: null,
  })
  useChatStore.setState({ sessions: {} })
  for (const id of [LOCAL, HOST_LANE]) useChatStore.getState().ensure(id)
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

it("names This Mac's lane in Desktop's top bar by its explicit name, then its first prompt", () => {
  expect(topBarTitle(LOCAL)).toBe('New session')
  prompt(LOCAL, '\n  First line of the prompt\nsecond line')
  expect(topBarTitle(LOCAL)).toBe('First line of the prompt')
  named(LOCAL, 'Explicit name')
  expect(topBarTitle(LOCAL)).toBe('Explicit name')
  named(LOCAL, '   ')
  expect(topBarTitle(LOCAL)).toBe('First line of the prompt')
})

it("names a Host lane by the Host's title on every surface before the chat has a name", () => {
  expect(hostTitles()).toEqual({
    row: 'Remote demo lane',
    phone: 'Remote demo lane',
    wide: 'Remote demo lane',
    desktop: 'Remote demo lane',
  })
})

it("prefers a running Host lane's live name on its row, and its Host title over the first prompt", () => {
  prompt(HOST_LANE, 'First prompt')
  expect(hostTitles().row).toBe('Remote demo lane')
  named(HOST_LANE, 'Live name')
  expect(hostTitles().row).toBe('Live name')
  lane({ activity: 'stopped' })
  expect(hostTitles().row).toBe('Remote demo lane')
  lane({ activity: 'failed', title: '' })
  expect(hostTitles().row).toBe('First prompt')
})
