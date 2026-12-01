// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ContextMenuHost } from '@/components/ContextMenu'
import { COMPACT_PLATFORM, desktopPlatform, PlatformProvider } from '@/platform/Platform'
import { mockRemoteHosts, MOCK_HOST_ID } from '@/dev/mockRemoteLanes'
import { mockBrainJob, mockBrainStatus } from '@/features/brain/mockBrainData'
import { useBrain } from '@/features/brain/useBrain'
import { useMachinesStore } from '@/stores/machines'
import { useRemoteLanesStore } from '@/stores/remoteLanes'
import { useSessionsStore } from '@/stores/sessions'
import type { BrainStatus } from '@shared/brain'
import type { HostConnectionView } from '@shared/ipc'
import { RemoteLanes } from './RemoteLanes'

/*
 * This Mac's lanes on its local service still belong to Desktop's Brain: their menu reads and
 * queues through Desktop's Brain IPC with the lane's saved pi session, which main resolves from
 * the service. A remote Host's lane keeps the Host's own Brain menu.
 */

const HARBOR = '00000000-0000-4000-8000-0000000000b1'
const SESSION = { sessionId: 'harbor-session', sessionPath: '/service/sessions/harbor.jsonl' }
const QUEUE = 'Queue for knowledge extraction'
const DESKTOP_BRAIN = desktopPlatform(true, false)

let root: Root
let container: HTMLDivElement
let resolved: typeof SESSION | null
let hold: Promise<void> | undefined
const invoke = vi.fn(async (channel: string, ..._args: unknown[]) => {
  await hold
  if (channel === 'app:serviceLaneSession') return resolved
  if (channel === 'brain:queue' || channel === 'brain:cancel' || channel === 'brain:neverRead')
    return useBrain.getState().status
  return undefined
})
const hostInvoke = vi.fn()

function brainStatus(patch: Partial<BrainStatus> = {}, titles: string[] = []): BrainStatus {
  const base = mockBrainStatus()
  return {
    ...base,
    prefs: { ...base.prefs, enabled: true, neverRead: { titles, sessionIds: [] } },
    ...patch,
  }
}

function hostView(local: boolean, title = 'Harbor billing'): HostConnectionView {
  const view = structuredClone(mockRemoteHosts[MOCK_HOST_ID]!)
  if (local) {
    view.local = true
    view.ownerLocal = true
  }
  view.lanes = [{ ...view.lanes[0]!, laneId: HARBOR, title }]
  return view
}

function render(view: HostConnectionView, platform = DESKTOP_BRAIN): void {
  useRemoteLanesStore.setState({ hosts: { [MOCK_HOST_ID]: view }, filter: MOCK_HOST_ID })
  act(() =>
    root.render(
      <PlatformProvider value={platform}>
        <RemoteLanes />
        <ContextMenuHost />
      </PlatformProvider>,
    ),
  )
}

async function rightClick(): Promise<void> {
  const row = container.querySelector('[data-testid=remote-session-row]')!
  const press = new MouseEvent('pointerdown', { bubbles: true, button: 2 })
  Object.defineProperty(press, 'pointerType', { value: 'mouse' })
  await act(async () => {
    row.dispatchEvent(press)
    row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
  })
  await act(async () => {})
}

function menuButtons(): HTMLButtonElement[] {
  const menu =
    document.querySelector('[data-testid=context-menu]') ??
    document.querySelector('[data-testid=context-menu-sheet]')
  return menu ? [...menu.querySelectorAll('button')] : []
}
const labels = () => menuButtons().map((b) => b.textContent ?? '')
const button = (label: string) => menuButtons().find((b) => b.textContent === label)
const calls = (channel: string) => invoke.mock.calls.filter(([name]) => name === channel)

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  Object.defineProperty(window, 'phosphor', {
    configurable: true,
    value: { invoke, hostBrain: { invoke: hostInvoke } },
  })
  invoke.mockClear()
  hostInvoke.mockClear()
  resolved = SESSION
  hold = undefined
  useBrain.setState({ status: brainStatus(), error: '', saving: false })
  useMachinesStore.setState({ remoteEnabled: true })
  useSessionsStore.setState({ live: {}, pinned: [], laneMarkers: {}, bulkDelete: null })
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

it("queues a This Mac service lane in Desktop's Brain with the lane's saved session", async () => {
  render(hostView(true))
  // Listing lanes resolves no session for any row.
  expect(calls('app:serviceLaneSession')).toEqual([])
  await rightClick()
  expect(calls('app:serviceLaneSession')).toEqual([['app:serviceLaneSession', HARBOR]])
  expect(labels()).toContain(QUEUE)
  expect(labels()).toContain('Never let Brain read this lane')
  expect(labels()).not.toContain('Brain read…')
  await act(async () => button(QUEUE)!.click())
  expect(calls('brain:queue')).toEqual([
    ['brain:queue', { sessionPath: SESSION.sessionPath, title: 'Harbor billing' }],
  ])
  expect(hostInvoke).not.toHaveBeenCalled()
})

it('shows Checking Brain… until main names the lane’s session', async () => {
  let release!: () => void
  hold = new Promise((resolve) => {
    release = resolve
  })
  render(hostView(true))
  await rightClick()
  expect(labels()).toContain('Checking Brain…')
  expect(labels()).not.toContain(QUEUE)
  await act(async () => release())
  await act(async () => {})
  expect(labels()).not.toContain('Checking Brain…')
  expect(labels()).toContain(QUEUE)
})

it('offers Read new messages, Read again, Cancel and the lane switch from Desktop’s Brain state', async () => {
  useBrain.setState({ status: brainStatus({ readSessionIds: [SESSION.sessionId] }) })
  render(hostView(true))
  await rightClick()
  expect(labels()).toContain('Read new messages for Brain')
  expect(labels()).toContain('Read again for Brain…')

  const job = mockBrainJob({ id: 'harbor-job', state: 'queued', ...SESSION })
  useBrain.setState({ status: brainStatus({ jobs: [job] }) })
  await rightClick()
  await act(async () => button('Cancel knowledge extraction')!.click())
  expect(calls('brain:cancel')).toEqual([['brain:cancel', 'harbor-job']])

  useBrain.setState({ status: brainStatus() })
  await rightClick()
  await act(async () => button('Never let Brain read this lane')!.click())
  expect(calls('brain:neverRead')).toEqual([['brain:neverRead', SESSION.sessionId, true]])
})

it('shows a title rule as a disabled row', async () => {
  useBrain.setState({ status: brainStatus({}, ['Kestrel']) })
  render(hostView(true, 'Kestrel planning'))
  await rightClick()
  expect(labels()).not.toContain(QUEUE)
  const rule = button('Brain never reads this lane (title rule in Settings › Brain)')
  expect(rule?.disabled).toBe(true)
})

it('offers nothing while Brain is off, or for a lane with no saved session yet', async () => {
  useBrain.setState({ status: { ...brainStatus(), prefs: mockBrainStatus().prefs } })
  render(hostView(true))
  await rightClick()
  expect(labels()).not.toContain(QUEUE)
  expect(labels()).not.toContain('Checking Brain…')

  useBrain.setState({ status: brainStatus() })
  resolved = null
  await rightClick()
  expect(labels()).not.toContain(QUEUE)
  expect(labels()).not.toContain('Checking Brain…')
  expect(calls('brain:queue')).toEqual([])
})

it("keeps a remote Host's lane, and a client with no local Brain, off Desktop's Brain", async () => {
  render(hostView(false))
  await rightClick()
  expect(calls('app:serviceLaneSession')).toEqual([])
  expect(labels()).not.toContain(QUEUE)

  render(hostView(true), COMPACT_PLATFORM)
  await rightClick()
  expect(calls('app:serviceLaneSession')).toEqual([])
  expect(labels()).not.toContain(QUEUE)
})
