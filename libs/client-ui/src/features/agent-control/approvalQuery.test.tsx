// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { mockRemoteHosts, MOCK_HOST_ID } from '@/dev/mockRemoteLanes'
import { useRemoteLanesStore } from '@/stores/remoteLanes'
import { refreshPendingApprovals, useHeldApprovals, type HeldApprovals } from './approvalQuery'

/* A list is held per connection: a new connection (a reconnect, another account) never
 * shows the old one, even when its first read fails. */

const ask = {
  confirmId: '00000000-0000-4000-8000-000000000001',
  digest: 'ab'.repeat(32),
  state: 'pending',
  expiresAt: Date.now() + 600_000,
  op: 'archive.purge',
  title: 'Purge archives',
  message: 'Remove archive abc?',
  origin: { kind: 'machine', label: 'Studio CLI' },
  items: [{ hostId: null, op: 'archive.purge', ids: ['abc'], labels: ['old lane'] }],
}
const ok = (data: unknown) => ({ status: 'ok', applies: 'now', text: 'Done', data })
/** Reads go out only on the machine's current connection. */
const connect = (machine: string, connectionToken: string): void =>
  useRemoteLanesStore.setState({
    hosts: { [machine]: { ...mockRemoteHosts[MOCK_HOST_ID]!, ops: true, connectionToken } },
  })
afterEach(() => vi.unstubAllGlobals())

it('keeps a list on its own connection only', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const invoke = vi
    .fn()
    .mockResolvedValueOnce(ok([ask]))
    .mockRejectedValue(new Error('down'))
  vi.stubGlobal('phosphor', { invoke })
  const seen: HeldApprovals[][] = []
  const one = [{ machine: 'm', connection: 'one' }]
  const two = [{ machine: 'm', connection: 'two' }]
  const Probe = ({ sources }: { sources: typeof one }) => {
    seen.push(useHeldApprovals(sources))
    return null
  }
  const root = createRoot(document.createElement('div'))
  try {
    connect('m', 'one')
    await act(async () => root.render(<Probe sources={one} />))
    await act(async () => refreshPendingApprovals(one[0]!))
    expect(seen.at(-1)?.[0]?.asks?.map((a) => a.title)).toEqual(['Purge archives'])
    await act(async () => refreshPendingApprovals(one[0]!))
    expect(seen.at(-1)?.[0]).toMatchObject({ asks: [{ title: 'Purge archives' }] })
    expect(seen.at(-1)?.[0]?.error).toBeInstanceOf(Error)
    connect('m', 'two')
    await act(async () => root.render(<Probe sources={two} />))
    expect(seen.at(-1)?.[0]).toEqual({ asks: null, error: null })
    await act(async () => refreshPendingApprovals(two[0]!))
    expect(seen.at(-1)?.[0]?.asks).toBeNull()
  } finally {
    act(() => root.unmount())
  }
})

it("forgets every list, and a read still in flight, when the client's owner changes", async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  let answer!: (value: unknown) => void
  const invoke = vi
    .fn()
    .mockResolvedValueOnce(ok([ask]))
    .mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
  vi.stubGlobal('phosphor', { invoke })
  const { clearCompactUi } = await import('@/shell/compact/compactLifecycle')
  connect('owned', 'first')
  const sources = [{ machine: 'owned', connection: 'first' }]
  const seen: HeldApprovals[][] = []
  const Probe = () => {
    seen.push(useHeldApprovals(sources))
    return null
  }
  const root = createRoot(document.createElement('div'))
  try {
    await act(async () => root.render(<Probe />))
    await act(async () => refreshPendingApprovals(sources[0]!))
    expect(seen.at(-1)?.[0]?.asks).toHaveLength(1)
    await act(async () => refreshPendingApprovals(sources[0]!))
    act(() => clearCompactUi())
    expect(seen.at(-1)?.[0]).toEqual({ asks: null, error: null })
    await act(async () => answer(ok([ask])))
    expect(seen.at(-1)?.[0]).toEqual({ asks: null, error: null })
  } finally {
    act(() => root.unmount())
  }
})
