// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mockRemoteHosts, mockRemoteInfo, MOCK_HOST_ID } from '@/dev/mockRemoteLanes'
import { NavigationProvider } from '@/navigation/Navigation'
import type { Location } from '@/navigation/location'
import { COMPACT_PLATFORM, PlatformProvider } from '@/platform/Platform'
import { useChatStore } from '@/stores/chat'
import { useMachinesStore } from '@/stores/machines'
import { usePromptStore } from '@/stores/prompt'
import { useRemoteLanesStore } from '@/stores/remoteLanes'
import { useSessionsStore } from '@/stores/sessions'
import { CompactLaneHeader } from './CompactLaneHeader'

const LANE = mockRemoteInfo.laneId!
const location: Extract<Location, { to: 'lane' }> = {
  to: 'lane',
  lane: { hostId: MOCK_HOST_ID, laneId: LANE },
  pane: 'chat',
}
let root: Root
let container: HTMLDivElement
const invoke = vi.fn().mockResolvedValue(undefined)
const navigate = vi.fn()

function controller(self: boolean): void {
  const hosts = structuredClone(mockRemoteHosts)
  hosts[MOCK_HOST_ID]!.lanes[0]!.control.controller = self
    ? { label: 'This phone', connected: true, self: true }
    : { label: 'Another Desktop', connected: true, self: false }
  act(() => useRemoteLanesStore.setState({ hosts }))
}
function render(at = location): void {
  act(() =>
    root.render(
      <PlatformProvider value={COMPACT_PLATFORM}>
        <NavigationProvider value={{ location: at, navigate }}>
          <CompactLaneHeader location={at} />
        </NavigationProvider>
      </PlatformProvider>,
    ),
  )
}
const button = (name: string | RegExp): HTMLButtonElement | undefined =>
  [...document.querySelectorAll('button')].find((b) =>
    typeof name === 'string'
      ? (b.getAttribute('aria-label') ?? b.textContent) === name
      : name.test(b.getAttribute('aria-label') ?? b.textContent ?? ''),
  )
const sheet = (): HTMLElement | null => document.querySelector('[role="dialog"]')

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  Object.defineProperty(window, 'phosphor', { configurable: true, value: { invoke } })
  useMachinesStore.setState({ machines: [] })
  useRemoteLanesStore.setState({ hosts: structuredClone(mockRemoteHosts) })
  useSessionsStore.setState({
    live: {
      [mockRemoteInfo.sessionId]: {
        phosphorId: mockRemoteInfo.sessionId,
        workspacePath: mockRemoteInfo.workspacePath,
        target: mockRemoteInfo.target,
        laneId: LANE,
      },
    },
  })
  useChatStore.setState({ sessions: {} } as unknown as Partial<
    ReturnType<typeof useChatStore.getState>
  >)
  invoke.mockClear()
  navigate.mockClear()
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

it('is one bar: Back and the lane title with its Host and, for a reader, its connection', () => {
  render()
  const header = container.querySelector('header')!
  expect([
    ...header.querySelectorAll(':scope > button, .compact-lane-actions button'),
  ]).toHaveLength(3)
  expect(button('Search lanes and pages')).not.toBeNull()
  expect(header.querySelector('select')).toBeNull()
  expect(header.textContent).toContain('Remote demo lane')
  // Who holds the lane is the locked composer's to say (LaneLock), at both widths.
  expect(header.textContent).toContain(`${MOCK_HOST_ID}·Connected`)
  expect(header.textContent).not.toContain('Controlled by')
  act(() => button('Back to lanes')!.click())
  expect(navigate).toHaveBeenCalledWith({ to: 'lanes', machine: MOCK_HOST_ID })
})

it('names a pane other than Chat and switches panes from the lane menu', () => {
  render({ ...location, pane: 'files' })
  expect(button(/^Lane menu/)!.textContent).toContain('Files')
  act(() => button(/^Lane menu/)!.click())
  const panes = sheet()!.querySelector('nav[aria-label="Lane panes"]')!
  expect(panes.querySelector('[aria-current="page"]')!.textContent).toBe('Files')
  act(() => button('Changes')!.click())
  expect(navigate).toHaveBeenCalledWith({ ...location, pane: 'changes' })
  expect(sheet()).toBeNull()
})

it('lists Subagents in the lane menu, as Desktop offers its pane (regression)', () => {
  render()
  act(() => button(/^Lane menu/)!.click())
  const panes = sheet()!.querySelector('nav[aria-label="Lane panes"]')!
  expect([...panes.querySelectorAll('button')].map((b) => b.textContent)).toContain('Subagents')
  act(() => button('Subagents')!.click())
  expect(navigate).toHaveBeenCalledWith({ ...location, pane: 'subagents' })
})

it('offers Take control to a reader and closes once the Host confirms', async () => {
  render()
  act(() => button(/^Lane menu/)!.click())
  expect(button('Release control')).toBeUndefined()
  await act(async () => button('Take control')!.click())
  expect(invoke).toHaveBeenCalledWith('hosts:takeControl', MOCK_HOST_ID, LANE)
  expect(sheet()).toBeNull()
})

it('keeps the menu open with the reason when the Host refuses', async () => {
  invoke.mockRejectedValueOnce(new Error('refused'))
  render()
  act(() => button(/^Lane menu/)!.click())
  await act(async () => button('Take control')!.click())
  expect(sheet()!.querySelector('[role="alert"]')!.textContent).toContain('could not confirm')
})

it('gives the controller Release and Stop, with Stop explained until a first message', () => {
  controller(true)
  render()
  act(() => button(/^Lane menu/)!.click())
  expect(button('Take control')).toBeUndefined()
  expect(button('Release control')!.disabled).toBe(false)
  const stop = button(/^Stop/)!
  expect(stop.disabled).toBe(true)
  expect(stop.textContent).toContain('Send a first message')
  act(() => button(/^New lane on/)!.click())
  expect(navigate).toHaveBeenCalledWith({ to: 'new', machine: MOCK_HOST_ID })
})

it('lists the shared lane actions in the sheet, with the same hints as every lane menu (regression)', () => {
  render()
  act(() => button(/^Lane menu/)!.click())
  const group = sheet()!.querySelector('[aria-label="Lane actions"]')!
  const rows = [...group.querySelectorAll('button')]
  expect(
    rows.map((b) => b.querySelector('span:not(.action-sheet-icon) > span')?.textContent),
  ).toEqual([
    'Rename…',
    'Make routine…',
    'Pin',
    'Lane marker…',
    'Take control',
    'Stop',
    'Mark read',
    'Move to…',
    'Export HTML…',
    'Copy debug info',
    'Copy spend',
    'Archive',
    `New lane on ${MOCK_HOST_ID}`,
  ])
  const row = (label: string) => rows.find((b) => b.textContent?.startsWith(label))!
  expect(row('Archive').disabled).toBe(true)
  expect(row('Archive').textContent).toContain('Take control first.')
  expect(row('Pin').disabled).toBe(true)
  expect(row('Pin').textContent).toContain('Update this Host')
})

it('lets the controller archive the lane from the sheet (regression)', () => {
  controller(true)
  act(() =>
    useRemoteLanesStore.setState((s) => ({
      hosts: {
        [MOCK_HOST_ID]: {
          ...s.hosts[MOCK_HOST_ID]!,
          capabilities: ['sessions.read', 'sessions.control', 'workspaces.write'],
          laneArchive: true,
        },
      },
    })),
  )
  render()
  act(() => button(/^Lane menu/)!.click())
  const remove = button(/^Archive/)
  expect(remove?.disabled).toBe(false)
  if (!remove) return
  act(() => remove.click())
  expect(sheet()?.getAttribute('aria-label')).not.toBe('Lane menu')
  expect(document.body.textContent).toContain('Archive lane')
})

const sessionRow = (label: string): HTMLButtonElement | undefined =>
  [
    ...(sheet()?.querySelectorAll<HTMLButtonElement>('[aria-label="Session options"] button') ??
      []),
  ].find((b) => b.textContent?.startsWith(label))

it('shows Session options in the lane sheet, disabled for a reader (regression)', () => {
  render()
  act(() => button(/^Lane menu/)!.click())
  for (const label of ['Compact now', 'Auto-compaction', 'Auto-retry', 'Steering', 'Follow-ups']) {
    expect(sessionRow(label)?.disabled, label).toBe(true)
    expect(sessionRow(label)?.textContent, label).toContain('Take control first.')
  }
  // Exporting reads the lane, so a reader may do it.
  expect(sessionRow('Export')?.disabled).toBe(false)
})

it("sends the controller's Compact now from the lane sheet through pi (regression)", async () => {
  const piCommand = vi.fn(async () => ({ success: true }))
  Object.defineProperty(window, 'phosphor', { configurable: true, value: { invoke, piCommand } })
  usePromptStore.setState({ requests: [] })
  controller(true)
  render()
  act(() => button(/^Lane menu/)!.click())
  expect(sessionRow('Auto-retry')?.disabled).toBe(false)
  expect(sessionRow('Export')?.disabled).toBe(false)
  await act(async () => sessionRow('Compact now')?.click())
  expect(sheet()?.getAttribute('aria-label')).not.toBe('Lane menu')
  const request = usePromptStore.getState().requests[0]
  if (request) await act(async () => usePromptStore.getState().dismiss(request, 'keep it short'))
  expect(piCommand).toHaveBeenCalledWith(mockRemoteInfo.sessionId, {
    type: 'compact',
    customInstructions: 'keep it short',
  })
})

it('reads Brain only once the lane menu opens, then queues this lane once from the sheet', async () => {
  const generation = '7d1f6a52-4a2e-4a7c-9a51-0c1f2b3d4e5f'
  const status = {
    supported: true,
    generation,
    revision: 3,
    prefs: { enabled: true, neverRead: { titles: [], sessionIds: [] } },
  }
  const hostInvoke = vi.fn(async (_target: unknown, request: { method: string }) =>
    request.method === 'brain:laneState'
      ? { excluded: false, activeJob: null, lastRead: null }
      : status,
  )
  Object.defineProperty(window, 'phosphor', {
    configurable: true,
    value: { invoke, hostBrain: { invoke: hostInvoke } },
  })
  const hosts = structuredClone(mockRemoteHosts)
  hosts[MOCK_HOST_ID] = { ...hosts[MOCK_HOST_ID]!, brain: true, brainAccess: ['read', 'configure'] }
  useRemoteLanesStore.setState({ hosts })
  render()
  expect(hostInvoke).not.toHaveBeenCalled()
  await act(async () => button(/^Lane menu/)!.click())
  await act(async () => {})
  act(() => button('Queue for knowledge extraction')!.click())
  await act(async () => {})
  expect(hostInvoke.mock.calls.map(([target, request]) => [target, request])).toEqual([
    [
      { hostId: MOCK_HOST_ID, connectionToken: 'mock-connection-1' },
      { method: 'brain:status', args: [] },
    ],
    [
      { hostId: MOCK_HOST_ID, connectionToken: 'mock-connection-1' },
      { method: 'brain:laneState', args: [LANE] },
    ],
    [
      { hostId: MOCK_HOST_ID, connectionToken: 'mock-connection-1' },
      { method: 'brain:queue', args: [LANE], expected: { generation, revision: 3 } },
    ],
  ])
})
