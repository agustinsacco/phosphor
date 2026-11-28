// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { DEFAULT_BRAIN_PREFS, type BrainPrefs } from '@shared/brain'
import type { HostBrainStatus } from '@shared/host-brain'
import type { HostBrainRequest } from '@shared/host-brain-request'
import { NavigationProvider } from '@/navigation/Navigation'
import { useRemoteLanesStore } from '@/stores/remoteLanes'
import { HostBrainSettings } from './HostBrainSettings'
import { mockBrainStatus } from './mockBrainData'

const initial = { ...DEFAULT_BRAIN_PREFS, enabled: true, model: 'harbor/reader' }
const ready = {
  state: 'ready' as const,
  connectionToken: 'same-connection',
  brain: true,
  brainAccess: ['read', 'configure'] as const,
  capabilities: [],
  repositories: [],
  lanes: [],
}
const target = (hostId: string) => ({ hostId, connectionToken: ready.connectionToken })

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: Error) => void
  const promise = new Promise<T>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}

function fixture() {
  const previous = useRemoteLanesStore.getState()
  const prefs: Record<'harbor' | 'ledger', BrainPrefs> = {
    harbor: initial,
    ledger: { ...initial, model: 'ledger/reader' },
  }
  const { agent, ...status } = mockBrainStatus()
  const current = (hostId: keyof typeof prefs): HostBrainStatus => ({
    ...status,
    jobs: [],
    agent: { waiting: agent.waiting, run: null },
    // Host status and mutation replies are deliberately not editable prefs.
    prefs: { ...prefs[hostId], model: null },
  })
  const invoke = vi.fn(async ({ hostId }: ReturnType<typeof target>, request: HostBrainRequest) => {
    const host = hostId as keyof typeof prefs
    switch (request.method) {
      case 'brain:status':
        return current(host)
      case 'brain:prefs':
        return prefs[host]
      case 'brain:setPrefs':
        prefs[host] = request.args[0]
        return current(host)
      default:
        throw new Error('Unexpected Brain method')
    }
  })
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('phosphor', {
    invoke: vi.fn(async () => ({ models: [] })),
    hostBrain: { invoke, approvals: vi.fn(async () => []) },
  })
  useRemoteLanesStore.setState({ hosts: { harbor: ready, ledger: ready }, snapshotStatus: 'ready' })
  const node = document.createElement('div')
  document.body.append(node)
  const root = createRoot(node)
  const render = async (hostId = 'harbor') => {
    await act(async () =>
      root.render(
        <NavigationProvider
          value={{ location: { to: 'page', page: 'brain', machine: hostId }, navigate: vi.fn() }}
        >
          <HostBrainSettings hostId={hostId} label={hostId} />
        </NavigationProvider>,
      ),
    )
  }
  const toggle = (label: string) =>
    node.querySelector<HTMLButtonElement>(`[role="switch"][aria-label="${label}"]`)!
  const recall = () => toggle('Recall in lanes')
  const auto = () => toggle('Brain Agent checks new knowledge on its own')
  const field = () => node.querySelector<HTMLInputElement>('[aria-label="Lane title pattern"]')!
  const draft = async (value: string) => {
    await act(async () => {
      const input = field()
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
  }
  const writes = () =>
    invoke.mock.calls.filter(([, request]) => request.method === 'brain:setPrefs')
  const restore = () => {
    act(() => root.unmount())
    node.remove()
    useRemoteLanesStore.setState(previous)
    vi.unstubAllGlobals()
  }
  return { node, current, prefs, invoke, render, recall, auto, field, draft, writes, restore }
}

it('keeps two settings saves and a pending title draft at the same knowledge revision', async () => {
  const s = fixture()
  try {
    await s.render()
    await s.draft('Pending Harbor rule')
    await act(async () => s.recall().click())
    expect(s.prefs.harbor.recall).toBe(!initial.recall)
    expect(s.field().value).toBe('Pending Harbor rule')
    expect(s.auto().disabled).toBe(false)
    await act(async () => s.auto().click())
    expect(s.prefs.harbor).toEqual({
      ...initial,
      recall: !initial.recall,
      agentAuto: !initial.agentAuto,
    })
    expect(s.prefs.ledger.model).toBe('ledger/reader')
    expect(s.field().value).toBe('Pending Harbor rule')
    const { generation, revision } = s.current('harbor')
    const afterFirst = { ...initial, recall: !initial.recall }
    expect(s.writes()).toEqual([
      [
        target('harbor'),
        {
          method: 'brain:setPrefs',
          args: [afterFirst, initial],
          expected: { generation, revision },
        },
      ],
      [
        target('harbor'),
        {
          method: 'brain:setPrefs',
          args: [s.prefs.harbor, afterFirst],
          expected: { generation, revision },
        },
      ],
    ])
  } finally {
    s.restore()
  }
})

it('does not rearm an unconfirmed save until a fresh editable read succeeds', async () => {
  const s = fixture()
  const pending = deferred<BrainPrefs>()
  try {
    await s.render()
    await s.draft('Pending Harbor rule')
    const normal = s.invoke.getMockImplementation()!
    s.invoke.mockImplementation((scope, request) => {
      if (request.method === 'brain:setPrefs') throw new Error('stale')
      if (request.method === 'brain:prefs') return pending.promise
      return normal(scope, request)
    })
    await act(async () => s.recall().click())
    expect(s.node.querySelector('[role="alert"]')?.textContent).toContain('did not confirm')
    expect(s.auto().disabled).toBe(true)
    await act(async () => s.auto().click())
    expect(s.writes()).toHaveLength(1)
    await act(async () => pending.reject(new Error('unavailable')))
    expect(s.auto().disabled).toBe(true)
    s.invoke.mockImplementation(normal)
    const retry = [...s.node.querySelectorAll('button')].find((b) => b.textContent === 'Retry')!
    await act(async () => retry.click())
    expect(s.auto().disabled).toBe(false)
    expect(s.field().value).toBe('Pending Harbor rule')
  } finally {
    s.restore()
  }
})

it.each(['switch Host', 'revoke configure'] as const)(
  'discards a late prefs read after %s without exposing the old editor',
  async (change) => {
    const s = fixture()
    const pending = deferred<BrainPrefs>()
    try {
      await s.render()
      await s.draft('Pending Harbor rule')
      const normal = s.invoke.getMockImplementation()!
      let reads = 0
      s.invoke.mockImplementation((scope, request) => {
        if (scope.hostId === 'harbor' && request.method === 'brain:prefs') {
          reads++
          return pending.promise
        }
        return normal(scope, request)
      })
      await act(async () => s.recall().click())
      expect(reads).toBe(1)
      expect(s.auto().disabled).toBe(true)
      if (change === 'switch Host') await s.render('ledger')
      else {
        await act(async () =>
          useRemoteLanesStore.setState({ hosts: { harbor: { ...ready, brainAccess: ['read'] } } }),
        )
      }
      await act(async () =>
        pending.resolve({ ...initial, neverRead: { titles: ['Old Harbor rule'], sessionIds: [] } }),
      )
      expect(s.node.textContent).not.toContain('Old Harbor rule')
      expect(s.field().value).toBe('')
      expect(s.auto().disabled).toBe(change === 'revoke configure')
      if (change === 'switch Host') await act(async () => s.auto().click())
      expect(s.writes().map(([scope]) => scope.hostId)).toEqual(
        change === 'switch Host' ? ['harbor', 'ledger'] : ['harbor'],
      )
    } finally {
      s.restore()
    }
  },
)
