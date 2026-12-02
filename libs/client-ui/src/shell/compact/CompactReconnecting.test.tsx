// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import type { HostConnectionView } from '@shared/ipc'
import { MOCK_HOST_ID, mockRemoteHosts, mockRemoteInfo } from '@/dev/mockRemoteLanes'
import { COMPACT_PLATFORM, WIDE_BROWSER_PLATFORM, PlatformProvider } from '@/platform/Platform'
import { NavigationProvider } from '@/navigation/Navigation'
import type { Location } from '@/navigation/location'
import { useRemoteLanesStore } from '@/stores/remoteLanes'
import { useSessionsStore } from '@/stores/sessions'
import { useMachinesStore } from '@/stores/machines'
import { HostWaitNote } from '@/features/machines/HostWaitNote'
import { BrowserShell } from './BrowserShell'

vi.hoisted(() => {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: () => ({ matches: false, addEventListener: () => {} }),
  })
})
vi.mock('./CompactLane', () => ({ CompactLane: () => null }))
vi.mock('./CompactHome', () => ({ CompactHome: () => null }))
vi.mock('./CompactNew', () => ({ CompactNew: () => null }))
vi.mock('./CompactSettings', () => ({ CompactSettings: () => null }))
vi.mock('./BrowserNavigation', () => ({ BrowserNavigation: () => null }))

const laneId = mockRemoteInfo.laneId!
const LANE: Location = { to: 'lane', lane: { hostId: MOCK_HOST_ID, laneId } }
const HOME: Location = { to: 'lanes' }
let root: Root | undefined
afterEach(() => {
  act(() => root?.unmount())
  document.body.innerHTML = ''
  useRemoteLanesStore.setState({ hosts: {}, snapshotStatus: 'idle' })
  useSessionsStore.setState({ live: {} })
})

function setHost(state: HostConnectionView['state']) {
  useMachinesStore.setState({ machines: [{ id: MOCK_HOST_ID, label: 'Studio' }] as never })
  useRemoteLanesStore.setState({
    hosts: { [MOCK_HOST_ID]: { ...mockRemoteHosts[MOCK_HOST_ID]!, state } },
    snapshotStatus: 'ready',
  })
}

async function render(location: Location, platform = COMPACT_PLATFORM, open = true) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  if (open)
    useSessionsStore.setState({
      live: {
        [mockRemoteInfo.sessionId]: { ...mockRemoteInfo, phosphorId: mockRemoteInfo.sessionId },
      } as never,
    })
  const el = document.createElement('div')
  document.body.append(el)
  root = createRoot(el)
  await act(async () =>
    root!.render(
      <PlatformProvider value={platform}>
        <NavigationProvider value={{ location, navigate: vi.fn() }}>
          <BrowserShell pending={false} />
        </NavigationProvider>
      </PlatformProvider>,
    ),
  )
  return el
}

const status = (el: HTMLElement) => el.querySelectorAll('[data-testid="compact-reconnecting"]')

it('says once, under the header, that a shown lane’s Host is reconnecting, then nothing', async () => {
  setHost('reconnecting')
  const el = await render(LANE)
  expect(status(el)).toHaveLength(1)
  expect(status(el)[0]!.getAttribute('role')).toBe('status')
  expect(status(el)[0]!.textContent).toBe('Reconnecting to Studio…')
  await act(async () => setHost('ready'))
  expect(status(el)).toHaveLength(0)
})

it('covers every machine on Home, and says Connecting for a first attempt', async () => {
  setHost('connecting')
  const el = await render(HOME)
  expect(status(el)[0]!.textContent).toBe('Connecting to Studio…')
  await act(async () => setHost('down'))
  // A Host that is down needs the user: its screens say so, not a status that resolves.
  expect(status(el)).toHaveLength(0)
})

it('leaves a lane that is not open yet to its own waiting screen', async () => {
  setHost('reconnecting')
  expect(status(await render(LANE, COMPACT_PLATFORM, false))).toHaveLength(0)
})

it('is the compact shell’s only: a wide browser keeps its notes', async () => {
  setHost('reconnecting')
  expect(status(await render(LANE, WIDE_BROWSER_PLATFORM))).toHaveLength(0)
})

it('is the one reconnect status: the lane composer’s note gives way to it', async () => {
  setHost('reconnecting')
  useSessionsStore.setState({
    live: {
      [mockRemoteInfo.sessionId]: { ...mockRemoteInfo, phosphorId: mockRemoteInfo.sessionId },
    } as never,
  })
  const note = async (platform: typeof COMPACT_PLATFORM) => {
    const el = document.createElement('div')
    document.body.append(el)
    const own = createRoot(el)
    await act(async () =>
      own.render(
        <PlatformProvider value={platform}>
          <HostWaitNote sessionId={mockRemoteInfo.sessionId} />
        </PlatformProvider>,
      ),
    )
    const text = el.textContent
    act(() => own.unmount())
    return text
  }
  expect(await note(COMPACT_PLATFORM)).toBe('')
  expect(await note(WIDE_BROWSER_PLATFORM)).toContain('Reconnecting to')
})

it('counts the machines when several are on their way back', async () => {
  const other = '00000000-0000-4000-8000-000000000077'
  const host = mockRemoteHosts[MOCK_HOST_ID]!
  useRemoteLanesStore.setState({
    hosts: {
      [MOCK_HOST_ID]: { ...host, state: 'connecting' },
      [other]: { ...host, state: 'reconnecting' },
    },
    snapshotStatus: 'ready',
  })
  expect(status(await render(HOME))[0]!.textContent).toBe('Reconnecting to 2 machines…')
})
