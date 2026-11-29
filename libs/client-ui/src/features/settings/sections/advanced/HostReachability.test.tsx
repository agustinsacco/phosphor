// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { MACHINE } from '@/features/machines/__fixtures__/control'
import { MOCK_HOST_ID, mockRemoteHosts } from '@/dev/mockRemoteLanes'
import { useMachinesStore } from '@/stores/machines'
import { useRemoteLanesStore } from '@/stores/remoteLanes'
import { HostSectionProvider } from '../../machine/HostSection'
import { HostReachability } from './HostReachability'

const ENROLLED = '00000000-0000-4000-8000-0000000000aa'
const now = Date.parse('2026-10-01T00:00:00Z')
const published = {
  status: 'ok',
  text: 'Tailscale serve: ours.',
  applies: 'now',
  data: { state: 'ours', endpoint: 'https://studio.tail123.ts.net:47615' },
}
const RECORD = {
  ...MACHINE,
  id: ENROLLED,
  label: 'Studio',
  platform: 'darwin' as const,
  lastSeenAt: new Date(now).toISOString(),
  state: 'running' as const,
  readiness: { pi: 'ok' as const, claude: 'ok' as const, tailscale: 'ok' as const },
  endpoint: null,
}
let reachAnswer: unknown = published
const invoke = vi.fn(async (channel: string, ..._args: unknown[]): Promise<unknown> =>
  channel === 'ops:run' ? reachAnswer : undefined,
)
let root: Root
let container: HTMLDivElement
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('phosphor', { invoke, platform: 'darwin' })
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  // Desktop main leaves This Mac's enrolled record out of the machines list (control:machines).
  useMachinesStore.setState({ machines: [], nowMs: now, clockOffsetMs: 0 })
  useRemoteLanesStore.setState({
    hosts: {
      [MOCK_HOST_ID]: {
        ...structuredClone(mockRemoteHosts[MOCK_HOST_ID]!),
        local: true,
        enrolledHostId: ENROLLED,
        directoryRecord: RECORD,
        configurationSupported: true,
        capabilities: ['sessions.read', 'sessions.control', 'machine.configure'],
      },
    },
  })
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  invoke.mockClear()
  reachAnswer = published
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const makeReachable = () =>
  [...container.querySelectorAll('button')].find(
    (b) => b.textContent === 'Make reachable from other devices',
  )
const render = (id = MOCK_HOST_ID) =>
  act(async () =>
    root.render(
      <HostSectionProvider machine={{ id, label: 'Studio' }} section="advanced" scoped={false}>
        <HostReachability />
      </HostSectionProvider>,
    ),
  )

it('shows the enrolled record’s reachability and makes it reachable through machine.reach', async () => {
  await render()
  expect(container.textContent).toContain('Not reachable yet')
  const button = [...container.querySelectorAll('button')].find(
    (b) => b.textContent === 'Make reachable from other devices',
  )
  expect(button).toBeDefined()
  await act(async () => button!.click())
  expect(invoke).toHaveBeenCalledWith(
    'ops:run',
    { kind: 'remote', hostId: MOCK_HOST_ID },
    { op: 'machine.reach', args: {} },
  )
  expect(container.textContent).toContain('Published.')
})

it('shows the Host’s refusal and keeps the action', async () => {
  reachAnswer = {
    status: 'denied',
    code: 'unavailable',
    text: 'Tailscale serve could not be changed.',
  }
  await render()
  const button = () =>
    [...container.querySelectorAll('button')].find(
      (b) => b.textContent === 'Make reachable from other devices',
    )
  await act(async () => button()!.click())
  expect(container.textContent).toContain('Tailscale serve could not be changed.')
  expect(button()).toBeDefined()
})

it('keeps the action while the address is absent; the published note lasts three minutes', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  await render()
  const button = () =>
    [...container.querySelectorAll('button')].find(
      (b) => b.textContent === 'Make reachable from other devices',
    )
  await act(async () => button()!.click())
  expect(container.textContent).toContain('Published.')
  expect(button()).toBeDefined()
  await act(async () => vi.advanceTimersByTime(179_000))
  expect(container.textContent).toContain('Published.')
  await act(async () => vi.advanceTimersByTime(1_000))
  expect(container.textContent).not.toContain('Published.')
  expect(button()).toBeDefined()
  vi.useRealTimers()
})

it('drops the action once the directory record the snapshot carries has an address', async () => {
  await render()
  expect(makeReachable()).toBeDefined()
  const host = useRemoteLanesStore.getState().hosts[MOCK_HOST_ID]!
  const endpoint = 'https://studio.tail123.ts.net:47615'
  await act(async () =>
    useRemoteLanesStore.setState({
      hosts: { [MOCK_HOST_ID]: { ...host, directoryRecord: { ...RECORD, endpoint } } },
    }),
  )
  expect(container.textContent).toContain('Reachable')
  expect(makeReachable()).toBeUndefined()
})

it('reads a remote Host’s record from the machines list', async () => {
  const host = useRemoteLanesStore.getState().hosts[MOCK_HOST_ID]!
  const { local: _local, enrolledHostId: _id, directoryRecord: _record, ...remote } = host
  useMachinesStore.setState({ machines: [RECORD] })
  useRemoteLanesStore.setState({ hosts: { [ENROLLED]: remote } })
  await render(ENROLLED)
  expect(container.textContent).toContain('Not reachable yet')
  expect(makeReachable()).toBeDefined()
})
