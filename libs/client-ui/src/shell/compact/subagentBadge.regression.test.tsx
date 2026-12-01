// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { MOCK_HOST_ID, mockRemoteHosts, mockRemoteInfo } from '@/dev/mockRemoteLanes'
import type { WorkEntry } from '@/features/chat/currentWork'
import { NavigationProvider } from '@/navigation/Navigation'
import type { Location } from '@/navigation/location'
import { COMPACT_PLATFORM, PlatformProvider, WIDE_BROWSER_PLATFORM } from '@/platform/Platform'
import { useMachinesStore } from '@/stores/machines'
import { useRemoteLanesStore } from '@/stores/remoteLanes'
import { useSessionsStore } from '@/stores/sessions'
import { CompactLane } from './CompactLane'
import { CompactLaneHeader } from './CompactLaneHeader'

/* The wide pane tabs and the phone lane sheet badge Subagents as Desktop's top bar does. */

const work = vi.hoisted(() => ({
  current: { entries: [] as Partial<WorkEntry>[], incomplete: false },
}))
vi.mock('@/features/chat/ChatView', () => ({ ChatView: () => <p>transcript</p> }))
vi.mock('@/features/chat/SessionMenu', () => ({ SessionMenu: () => null }))
vi.mock('@/features/chat/currentWork', async (original) => ({
  ...(await original<object>()),
  useCurrentWork: () => ({ ...work.current, tools: {}, items: [] }),
}))
vi.mock('@/stores/remoteLanes', async (original) => ({
  ...(await original<object>()),
  openRemoteLane: vi.fn(async () => true),
}))

const lane = { hostId: MOCK_HOST_ID, laneId: mockRemoteInfo.laneId! }
const location: Extract<Location, { to: 'lane' }> = { to: 'lane', lane, pane: 'chat' }
let root: Root
let el: HTMLDivElement

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('phosphor', { invoke: vi.fn().mockResolvedValue(undefined) })
  useMachinesStore.setState({ machines: [] })
  useRemoteLanesStore.setState({
    hosts: structuredClone(mockRemoteHosts),
    snapshotStatus: 'ready',
    filter: MOCK_HOST_ID,
  })
  useSessionsStore.setState({
    live: {
      [mockRemoteInfo.sessionId]: { ...mockRemoteInfo, phosphorId: mockRemoteInfo.sessionId },
    },
  })
  work.current = {
    entries: [
      { active: 2, attention: true, state: 'running' },
      { active: 1, attention: false, state: 'running' },
    ],
    incomplete: false,
  }
  el = document.createElement('div')
  document.body.append(el)
  root = createRoot(el)
})
afterEach(() => {
  act(() => root.unmount())
  el.remove()
  useRemoteLanesStore.setState({ hosts: {}, snapshotStatus: 'idle', filter: 'local' })
  useSessionsStore.setState({ live: {} })
  vi.unstubAllGlobals()
})

it("badges a wide browser's Subagents tab with the active count and its mark", async () => {
  await act(async () =>
    root.render(
      <PlatformProvider value={WIDE_BROWSER_PLATFORM}>
        <CompactLane location={location} navigate={() => {}} />
      </PlatformProvider>,
    ),
  )
  const tab = [...el.querySelectorAll('.compact-lane-tabs button')].find((button) =>
    button.textContent?.startsWith('Subagents'),
  )!
  expect(tab.querySelector('[data-tooltip="3 subagents active"]')?.textContent).toBe('3')
  expect(tab.querySelector('[data-tooltip="Needs parent attention"]')?.textContent).toBe('!')
})

it("names the phone lane sheet's Subagents row's activity", async () => {
  work.current = { entries: [{ active: 1, attention: false, state: 'running' }], incomplete: true }
  await act(async () =>
    root.render(
      <PlatformProvider value={COMPACT_PLATFORM}>
        <NavigationProvider value={{ location, navigate: vi.fn() }}>
          <CompactLaneHeader location={location} />
        </NavigationProvider>
      </PlatformProvider>,
    ),
  )
  act(() => el.querySelector<HTMLButtonElement>('.compact-lane-title')!.click())
  const row = [...document.querySelectorAll('[aria-label="Lane panes"] button')].find((button) =>
    button.textContent?.startsWith('Subagents'),
  )!
  expect(row.querySelector('.action-sheet-hint')?.textContent).toBe(
    '1 subagent active · Status unavailable',
  )
})
