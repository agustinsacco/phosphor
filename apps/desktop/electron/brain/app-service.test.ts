import { afterEach, expect, it, vi } from 'vitest'
import type { BrainService } from '@phosphor/brain-runtime/types'
import { BrainAppService } from './app-service'
import { BrainOwnerMoved } from './owner-gate'

const registration = (recall: boolean) => ({
  service: 'brain' as const,
  endpoint: '/fake',
  token: 'fixture',
  recall,
})
const bridge = { registration, close: vi.fn() }
const app = () => new BrainAppService(async () => bridge)
const apps: BrainAppService[] = []
afterEach(async () => {
  await Promise.all(apps.splice(0).map((s) => s.dispose()))
})
function setup() {
  const service = app()
  apps.push(service)
  let recall = true
  service.install(
    async () => ({ recallLaunch: async () => (recall ? {} : undefined) }) as BrainService,
    vi.fn(),
  )
  const view = {
    state: 'ready',
    connectionToken: 'first',
    ownerLocal: true,
    cursor: { epoch: 'e', seq: 1 },
    lanes: [{ laneId: 'id', activity: 'working' }],
  }
  const call = vi.fn(
    async (_method: string, _params?: unknown): Promise<{ ok: boolean; data: unknown }> => ({
      ok: true,
      data: { registered: true },
    }),
  )
  const connection = { snapshot: () => view, call }
  return {
    service,
    view,
    call,
    connection,
    setRecall: (value: boolean) => {
      recall = value
      service.brainChanged()
    },
  }
}

it('registers only on the attested connection; sends changed recall and registers again after reconnect', async () => {
  const { service, view, call, connection, setRecall } = setup()
  view.ownerLocal = false
  service.ownerChanged(connection)
  expect(call).not.toHaveBeenCalled()
  view.ownerLocal = true
  service.ownerChanged(connection)
  await vi.waitFor(() =>
    expect(call).toHaveBeenCalledWith('app.service.register', registration(true)),
  )
  service.ownerChanged(connection)
  setRecall(true)
  setRecall(false)
  await vi.waitFor(() => expect(call).toHaveBeenCalledTimes(2))
  expect(call).toHaveBeenLastCalledWith('app.service.register', registration(false))
  service.ownerChanged(undefined)
  view.connectionToken = 'second'
  service.ownerChanged(connection)
  await vi.waitFor(() => expect(call).toHaveBeenCalledTimes(3))
  expect(call).toHaveBeenLastCalledWith('app.service.register', registration(false))
})

it('joins working and needs-input lanes to exact session files, waiting when the owner/index is unavailable', async () => {
  const { service, view, connection, call } = setup()
  expect(service.busy('/a')).toBe(true)
  call.mockImplementation(async (method, params) => ({
    ok: true,
    data:
      method !== 'owner.index'
        ? { registered: true }
        : (params as { after?: string }).after
          ? { lanes: [{ laneId: 'id', sessionFile: '/a' }] }
          : { lanes: [], next: 'before-id' },
  }))
  service.ownerChanged(connection)
  service.lanesSnapshot()
  service.ownerChanged(connection)
  expect(service.busy('/other')).toBe(true)
  await vi.waitFor(() => expect(service.busy('/other')).toBe(false))
  expect(service.busy('/a')).toBe(true)
  view.cursor.seq++
  view.lanes[0]!.activity = 'needs-input'
  service.ownerChanged(connection)
  expect(service.busy('/a')).toBe(true)
  view.cursor.seq++
  view.lanes[0]!.activity = 'idle'
  service.ownerChanged(connection)
  expect(service.busy('/a')).toBe(false)
  service.ownerChanged(undefined)
  expect(service.busy('/other')).toBe(true)
})

it('ignores cached idle rows until the new connection receives its initial lanes frame', () => {
  const { service, view, connection } = setup()
  view.lanes = []
  service.ownerChanged(connection)
  expect(service.busy('/lane')).toBe(true)
  service.lanesSnapshot()
  service.ownerChanged(connection)
  expect(service.busy('/lane')).toBe(false)
  service.ownerChanged(undefined)
  view.connectionToken = 'reconnected'
  service.ownerChanged(connection)
  // ready and pending-command replay both notify before the first snapshot arrives.
  service.ownerChanged(connection)
  expect(service.busy('/lane')).toBe(true)
  service.lanesSnapshot()
  service.ownerChanged(connection)
  expect(service.busy('/lane')).toBe(false)
})

it('stops registering, without a report or a retry, once Brain moved to the service', async () => {
  vi.useFakeTimers()
  try {
    const service = app()
    apps.push(service)
    const report = vi.fn()
    const source = vi.fn(() => Promise.reject(new BrainOwnerMoved('host')))
    service.install(source, report)
    const call = vi.fn()
    const view = { state: 'ready', connectionToken: 't', ownerLocal: true, lanes: [] }
    service.ownerChanged({ snapshot: () => view, call } as never)
    await vi.waitFor(() => expect(source).toHaveBeenCalledTimes(1))
    await vi.advanceTimersByTimeAsync(20_000)
    expect(source).toHaveBeenCalledTimes(1)
    expect(report).not.toHaveBeenCalled()
    expect(call).not.toHaveBeenCalled()
  } finally {
    vi.useRealTimers()
  }
})

it('does not call the creating accessor on an early attested connection before ownership settles', async () => {
  let legacy = false
  const service = new BrainAppService(
    async () => bridge,
    () => legacy,
  )
  apps.push(service)
  const source = vi.fn(async () => ({ recallLaunch: async () => undefined }) as BrainService)
  const call = vi.fn(async () => ({ ok: true }))
  service.install(source, vi.fn())
  service.ownerChanged({
    snapshot: () => ({ state: 'ready', ownerLocal: true, connectionToken: 'early', lanes: [] }),
    call,
  })
  expect(source).not.toHaveBeenCalled()
  expect(call).not.toHaveBeenCalled()
  legacy = true
  service.brainChanged()
  await vi.waitFor(() => expect(call).toHaveBeenCalledTimes(1))
  expect(source).toHaveBeenCalledTimes(1)
})

it("names a service lane's saved session from the attested owner index, else nothing", async () => {
  const { service, view, connection, call } = setup()
  const rows = [
    { laneId: 'saved', sessionFile: '/s/saved.jsonl', sessionId: 'saved-session' },
    { laneId: 'fresh', sessionFile: null, sessionId: null },
  ]
  call.mockImplementation(async (method, params) => ({
    ok: true,
    data:
      method !== 'owner.index'
        ? { registered: true }
        : (params as { after?: string }).after
          ? { lanes: rows.slice(1) }
          : { lanes: rows.slice(0, 1), next: 'saved' },
  }))
  // No attested connection yet: nothing is read.
  await expect(service.serviceLane('saved')).resolves.toBeNull()
  expect(call).not.toHaveBeenCalled()
  service.ownerChanged(connection)
  await expect(service.serviceLane('saved')).resolves.toEqual({
    sessionId: 'saved-session',
    sessionPath: '/s/saved.jsonl',
  })
  await expect(service.serviceLane('fresh')).resolves.toBeNull()
  await expect(service.serviceLane('missing')).resolves.toBeNull()
  view.ownerLocal = false
  service.ownerChanged(connection)
  await expect(service.serviceLane('saved')).resolves.toBeNull()
})

it('keeps extractions waiting while a working lane has no saved file in the index', async () => {
  const { service, connection, call } = setup()
  call.mockImplementation(async (method) => ({
    ok: true,
    data:
      method !== 'owner.index'
        ? { registered: true }
        : { lanes: [{ laneId: 'id', sessionFile: null, sessionId: null }] },
  }))
  service.ownerChanged(connection)
  service.lanesSnapshot()
  service.ownerChanged(connection)
  expect(service.busy('/a')).toBe(true)
  await vi.waitFor(() =>
    expect(call.mock.calls.filter(([method]) => method === 'owner.index').length).toBe(1),
  )
  await Promise.resolve()
  expect(service.busy('/a')).toBe(true)
})
