// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { OpsRunRequest } from '@phosphor/shared/host-protocol-ops'
import { mockRemoteHosts, MOCK_HOST_ID } from '@/dev/mockRemoteLanes'
import { MACHINE } from '@/features/machines/__fixtures__/control'
import { NavigationProvider } from '@/navigation/Navigation'
import { PlatformProvider, WIDE_BROWSER_PLATFORM } from '@/platform/Platform'
import { useMachinesStore } from '@/stores/machines'
import { useRemoteLanesStore } from '@/stores/remoteLanes'
import { BottomTabs } from './BottomTabs'
import { CompactHome } from './CompactHome'

/* A Review opened from Home belongs to the connection its ask was read on, and stays open
 * to say the ask expired; expiry does not wait for a read to succeed. */

vi.mock('./MachineScopeChips', () => ({ MachineScopeChips: () => null }))

const ask = (expiresAt: number) => ({
  confirmId: '00000000-0000-4000-8000-000000000001',
  digest: 'ab'.repeat(32),
  state: 'pending',
  expiresAt,
  op: 'archive.purge',
  title: 'Purge archives',
  message: 'Remove archive abc?',
  origin: { kind: 'machine', label: 'Studio CLI' },
  items: [{ hostId: MOCK_HOST_ID, op: 'archive.purge', ids: ['abc'], labels: ['old lane'] }],
})
const ok = (data: unknown) => ({ status: 'ok', applies: 'now', text: 'Done', data })
const invoke = vi.fn()
const sent = (op: string) => invoke.mock.calls.filter(([, , req]) => req?.op === op).length
let list: unknown[] | Error
let root: Root
let el: HTMLDivElement

function hosts(token: string, needsInput = false) {
  const next = structuredClone(mockRemoteHosts)
  const host = next[MOCK_HOST_ID]!
  host.ops = true
  host.connectionToken = token
  if (needsInput) host.lanes = [{ ...host.lanes[0]!, activity: 'needs-input' }]
  return next
}
const button = (name: string) =>
  [...document.body.querySelectorAll('button')].find(
    (b) => (b.getAttribute('aria-label') ?? b.textContent?.trim()) === name,
  )
const needsYou = () => el.querySelector('section[aria-label="Needs you"]')?.textContent ?? ''
const focus = () =>
  act(async () => {
    window.dispatchEvent(new Event('focus'))
  })

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('phosphor', { invoke })
  window.matchMedia = vi
    .fn()
    .mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })
  invoke.mockImplementation(async (channel: string, _target, req: OpsRunRequest) => {
    if (channel !== 'ops:run') return undefined
    if (req.op !== 'confirm.list') return ok(null)
    if (list instanceof Error) throw list
    return ok(list)
  })
  useMachinesStore.setState({
    loading: false,
    error: null,
    machines: [{ ...MACHINE, id: MOCK_HOST_ID, label: 'bee2' }],
  })
  el = document.body.appendChild(document.createElement('div'))
  root = createRoot(el)
})
afterEach(() => {
  act(() => root.unmount())
  document.body.innerHTML = ''
  invoke.mockReset()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

async function home(): Promise<void> {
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
}

it('closes a Review whose connection changed, sending no decision', async () => {
  list = [ask(Date.now() + 600_000)]
  useRemoteLanesStore.setState({ hosts: hosts('A', true), snapshotStatus: 'ready' })
  await home()
  await act(async () => button('Review Purge archives')!.click())
  expect(document.body.textContent).toContain('Remove archive abc?')
  // Another Needs you row (the asking lane) keeps the section on screen across the change.
  await act(async () => useRemoteLanesStore.setState({ hosts: hosts('B', true) }))
  expect(document.body.textContent).not.toContain('Remove archive abc?')
  expect(button('Approve')).toBeUndefined()
  expect(sent('confirm.approve') + sent('confirm.deny')).toBe(0)
})

it('drops an expired ask from Needs you and the badge though the refresh failed', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  list = [ask(Date.now() + 5_000)]
  useRemoteLanesStore.setState({ hosts: hosts('A'), snapshotStatus: 'ready' })
  await home()
  expect(needsYou()).toContain('Purge archives')
  list = new Error('offline')
  await act(async () => vi.advanceTimersByTimeAsync(6_000))
  await focus()
  expect(needsYou()).not.toContain('Purge archives')
  expect(el.querySelector('.browser-tab-badge')).toBeNull()
})

it('keeps the open Review, expired and refusing Approve, when a refresh drops its ask', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  list = [ask(Date.now() + 5_000)]
  useRemoteLanesStore.setState({ hosts: hosts('A'), snapshotStatus: 'ready' })
  await home()
  await act(async () => button('Review Purge archives')!.click())
  await vi.waitFor(() => expect(button('Approve')!.disabled).toBe(false))
  list = []
  await act(async () => vi.advanceTimersByTimeAsync(6_000))
  await focus()
  expect(document.body.textContent).toContain('This request expired.')
  expect(button('Approve')!.disabled).toBe(true)
})
