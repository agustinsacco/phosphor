// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { OpsRunRequest } from '@phosphor/shared/host-protocol-ops'
import { mockRemoteHosts, MOCK_HOST_ID } from '@/dev/mockRemoteLanes'
import { MACHINE } from '@/features/machines/__fixtures__/control'
import { NavigationProvider } from '@/navigation/Navigation'
import { COMPACT_PLATFORM, PlatformProvider, WIDE_BROWSER_PLATFORM } from '@/platform/Platform'
import { useMachinesStore } from '@/stores/machines'
import { useRemoteLanesStore } from '@/stores/remoteLanes'
import { BottomTabs } from './BottomTabs'
import { CompactHome } from './CompactHome'

/* Home's Needs you lists a machine's own asks as rows that open Review; a lane's asks
 * stay on that lane's row. */

vi.mock('./MachineScopeChips', () => ({ MachineScopeChips: () => null }))

const confirmId = '00000000-0000-4000-8000-000000000001'
const base = {
  digest: 'ab'.repeat(32),
  state: 'pending',
  expiresAt: Date.now() + 600_000,
  op: 'archive.purge',
  message: 'Remove archive abc?',
  items: [{ hostId: MOCK_HOST_ID, op: 'archive.purge', ids: ['abc'], labels: ['old lane'] }],
}
const machineAsk = {
  ...base,
  confirmId,
  title: 'Purge archives',
  origin: { kind: 'machine', label: 'Studio CLI' },
}
const laneAsk = {
  ...base,
  confirmId: '00000000-0000-4000-8000-000000000002',
  title: 'Lane purge',
  dialogId: 'dlg',
  origin: { kind: 'agent', label: 'Lane A' },
}
const ok = (data: unknown) => ({ status: 'ok', applies: 'now', text: 'Done', data })
const invoke = vi.fn()
let root: Root
let el: HTMLDivElement
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('phosphor', { invoke })
  window.matchMedia = vi
    .fn()
    .mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })
  invoke.mockImplementation(async (channel: string, _target, req: OpsRunRequest) =>
    channel === 'ops:run' && req.op === 'confirm.list' ? ok([machineAsk, laneAsk]) : undefined,
  )
  const hosts = structuredClone(mockRemoteHosts)
  hosts[MOCK_HOST_ID]!.ops = true
  useMachinesStore.setState({
    loading: false,
    error: null,
    machines: [{ ...MACHINE, id: MOCK_HOST_ID, label: 'bee2' }],
  })
  useRemoteLanesStore.setState({ hosts, snapshotStatus: 'ready' })
  el = document.body.appendChild(document.createElement('div'))
  root = createRoot(el)
})
afterEach(() => {
  act(() => root.unmount())
  document.body.innerHTML = ''
  invoke.mockReset()
  vi.unstubAllGlobals()
})

it("lists a machine's ask in Needs you and opens its Review", async () => {
  await act(async () =>
    root.render(
      <PlatformProvider value={WIDE_BROWSER_PLATFORM}>
        <NavigationProvider value={{ location: { to: 'lanes' }, navigate: vi.fn() }}>
          <CompactHome />
        </NavigationProvider>
      </PlatformProvider>,
    ),
  )
  const needsYou = el.querySelector('section[aria-label="Needs you"]')
  expect(needsYou?.textContent).toContain('Purge archives')
  expect(needsYou?.textContent).toContain('Studio CLI')
  expect(needsYou?.textContent).not.toContain('Lane purge')
  const review = [...needsYou!.querySelectorAll('button')].find(
    (b) => b.getAttribute('aria-label') === 'Review Purge archives',
  )
  expect(document.body.textContent).not.toContain('Remove archive abc?')
  await act(async () => review!.click())
  expect(document.body.textContent).toContain('Remove archive abc?')
})

it('says which machine is offline, since its lanes and asks cannot be read', async () => {
  useRemoteLanesStore.setState((s) => ({
    hosts: { [MOCK_HOST_ID]: { ...s.hosts[MOCK_HOST_ID]!, state: 'down' } },
  }))
  await act(async () =>
    root.render(
      <PlatformProvider value={WIDE_BROWSER_PLATFORM}>
        <NavigationProvider value={{ location: { to: 'lanes' }, navigate: vi.fn() }}>
          <CompactHome />
        </NavigationProvider>
      </PlatformProvider>,
    ),
  )
  expect(el.textContent).toContain('bee2 is not connected. Its lanes and requests may need you.')
  expect(invoke).not.toHaveBeenCalledWith('ops:run', expect.anything(), expect.anything())
})

it("counts a machine's ask in the Home tab's badge, as Needs you does", async () => {
  await act(async () =>
    root.render(
      <PlatformProvider value={WIDE_BROWSER_PLATFORM}>
        <NavigationProvider value={{ location: { to: 'lanes' }, navigate: vi.fn() }}>
          <CompactHome />
          <BottomTabs />
        </NavigationProvider>
      </PlatformProvider>,
    ),
  )
  expect(el.querySelector('section[aria-label="Needs you"]')?.textContent).toContain('· 1')
  expect(el.querySelector('.browser-tab-badge')?.getAttribute('aria-label')).toBe('1 need you')
})

it('keeps offline Hosts behind one compact Home action that opens Machines', async () => {
  useRemoteLanesStore.setState((s) => ({
    hosts: { [MOCK_HOST_ID]: { ...s.hosts[MOCK_HOST_ID]!, state: 'down' } },
  }))
  const navigate = vi.fn()
  await act(async () =>
    root.render(
      <PlatformProvider value={COMPACT_PLATFORM}>
        <NavigationProvider value={{ location: { to: 'lanes' }, navigate }}>
          <CompactHome />
        </NavigationProvider>
      </PlatformProvider>,
    ),
  )
  expect(el.textContent).not.toContain('Its lanes and requests may need you.')
  const offline = [...el.querySelectorAll('button')].find(
    (node) => node.textContent === '1 machine offline',
  )
  expect(offline).toBeDefined()
  act(() => offline!.click())
  expect(navigate).toHaveBeenCalledWith({ to: 'page', page: 'machines' })
})
