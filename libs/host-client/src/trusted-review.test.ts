import { afterEach, expect, it, vi } from 'vitest'
import type { ClientFrame, LaneSummary } from '@phosphor/shared/host-protocol'
import type { ExtensionUIRequest } from '@phosphor/shared/rpc'
import type { createHostConnection, LaneFrame } from './connection'
import { opsRun } from './ops'
import { createLaneProjection } from './projection'
import { createRemoteLanes } from './remote-lanes'
import { createRequests } from './requests'

// Opt-in options for a trusted reviewer that must send one exact decision, never a replay.

afterEach(() => vi.useRealTimers())

const LANE = '11111111-2222-4333-8444-555555555555'
const HOST = '33333333-3333-4333-8333-333333333333'
const CLIENT = '22222222-2222-4222-8222-222222222222'
const approve = {
  type: 'command',
  requestId: 'approve',
  op: { type: 'ops.run', op: 'confirm.approve', args: { confirmId: 'c' } },
} satisfies ClientFrame

it('a no-replay command settles unknown on disconnect and is never resent', () => {
  vi.useFakeTimers()
  const write = vi.fn((_frame: ClientFrame) => true)
  const requests = createRequests({
    now: Date.now,
    write,
    later: setTimeout,
    canReplay: () => true,
    changed() {},
    transportFailed() {},
  })
  const settled = vi.fn()
  const kept = vi.fn()
  const other = { ...approve, requestId: 'other' }
  requests.track(approve, settled, false)
  requests.track(other, kept)
  requests.disconnect(1000)
  expect(settled).toHaveBeenCalledExactlyOnceWith({ requestId: 'approve', status: 'unknown' })
  expect(kept).not.toHaveBeenCalled()
  requests.prepareReplay()
  requests.flushReplay()
  expect(write).toHaveBeenCalledExactlyOnceWith(other)
  requests.close()
})

it('opsRun passes replay:false to the command send only when asked', async () => {
  const send = vi.fn(async () => ({
    requestId: 'r',
    status: 'done' as const,
    data: { status: 'ok', text: 'Done', applies: 'now' },
  }))
  const request = { op: 'confirm.approve', args: { confirmId: 'c' } }
  await opsRun({ send, call: vi.fn() }, request, { write: true, replay: false })
  expect(send).toHaveBeenCalledExactlyOnceWith(
    { type: 'ops.run', ...request },
    undefined,
    undefined,
    {
      replay: false,
    },
  )
})

const dialog = (id: string, timeout?: number): ExtensionUIRequest => ({
  type: 'extension_ui_request',
  id,
  method: 'confirm',
  title: 'Continue?',
  message: 'Scripted question',
  ...(timeout === undefined ? {} : { timeout }),
})

it('the projection marks only snapshot dialogs age-unknown and stores nothing else new', () => {
  let now = 1_000
  const projection = createLaneProjection({ now: () => now, overflow() {} })
  projection.apply({ kind: 'extension-ui', request: dialog('restored', 500) }, true)
  now = 1_200
  projection.apply({ kind: 'extension-ui', request: dialog('live', 500) })
  expect(projection.dialog('restored')).toEqual({
    request: dialog('restored', 500),
    expires: 1_500,
    ageUnknown: true,
  })
  expect(projection.dialog('live')).toEqual({ request: dialog('live', 500), expires: 1_700 })
  expect(projection.dialog('missing')).toBeUndefined()
  now = 1_600
  expect(projection.dialog('restored')).toBeUndefined()
})

it('storing a live untimed dialog reads no clock, as before the review options existed', () => {
  const now = vi.fn(() => 1_000)
  const projection = createLaneProjection({ now, overflow() {} })
  projection.apply({ kind: 'extension-ui', request: dialog('untimed') })
  expect(now).not.toHaveBeenCalled()
  expect(projection.dialog('untimed')).toEqual({ request: dialog('untimed'), expires: undefined })
})

function lanes(controller: string | null) {
  let generation = 1
  const summary = {
    laneId: LANE,
    activity: 'needs-input',
    control: {
      fence: 7,
      controller: controller && { clientId: controller, label: 'Phone', connected: true },
    },
  }
  let receive: (frame: LaneFrame) => void = () => {}
  const send = vi.fn(async () => ({ requestId: 'r', status: 'done' as const }))
  const c = {
    snapshot: () => ({
      state: 'ready',
      capabilities: ['sessions.read', 'sessions.control'],
      lanes: [summary],
    }),
    incarnation: () => ({ generation }),
    watchLane: (_id: string, listen: typeof receive) => {
      receive = listen
      return () => {}
    },
    send,
  } as unknown as ReturnType<typeof createHostConnection>
  const remote = createRemoteLanes({
    identity: { randomUUID: () => '00000000-0000-4000-8000-000000000001', randomHex: () => 'ab' },
    connection: () => c,
    label: () => 'Studio',
    present: () => true,
    changed() {},
  })
  const snapshot = (dialogs: ExtensionUIRequest[]) =>
    receive({
      type: 'snapshot',
      id: 'watch',
      laneId: LANE,
      reset: true,
      snapshot: {
        summary: summary as LaneSummary,
        cursor: { epoch: 'epoch', seq: 1 },
        state: null,
        messages: [],
        pending: [],
        dialogs,
        ui: [],
      },
    })
  const live = (request: ExtensionUIRequest) =>
    receive({
      type: 'event',
      id: 'watch',
      laneId: LANE,
      cursor: { epoch: 'epoch', seq: 2 },
      event: { kind: 'pi', push: { kind: 'extension-ui', request } },
    } as LaneFrame)
  const window = { id: 1, destroyed: () => false, send: vi.fn() }
  const reconnect = () => generation++
  return { remote, summary, send, snapshot, live, window, reconnect }
}

it('pendingDialog reads one open dialog with its lane, fence, controller and freshness', async () => {
  const t = lanes(CLIENT)
  const opening = t.remote.open(t.window, HOST, LANE)
  t.snapshot([dialog('restored', 5_000)])
  const info = await opening
  t.live(dialog('live'))
  expect(t.remote.pendingDialog(1, HOST, LANE, 'restored')).toMatchObject({
    handle: info.sessionId,
    hostId: HOST,
    laneId: LANE,
    request: dialog('restored', 5_000),
    ageUnknown: true,
    fence: 7,
    controller: CLIENT,
  })
  expect(t.remote.pendingDialog(1, HOST, LANE, 'live')).not.toHaveProperty('ageUnknown')
  expect(t.remote.handleDialog(1, info.sessionId, 'live')).toMatchObject({ laneId: LANE })
  expect(t.remote.handleDialog(2, info.sessionId, 'live')).toBeUndefined()
  expect(t.remote.pendingDialog(1, HOST, LANE, 'other')).toBeUndefined()
  expect(t.remote.pendingDialog(2, HOST, LANE, 'live')).toBeUndefined()
  t.remote.clear()
})

it('a timed dialog replayed on a resumed subscription has an unknown age until a new snapshot', async () => {
  const t = lanes(CLIENT)
  const opening = t.remote.open(t.window, HOST, LANE)
  t.snapshot([])
  await opening
  t.live(dialog('live', 5_000))
  t.reconnect()
  // The Host replays retained events after a cursor resume as ordinary event frames.
  t.live(dialog('replayed', 5_000))
  t.live(dialog('untimed'))
  expect(t.remote.pendingDialog(1, HOST, LANE, 'live')).not.toHaveProperty('ageUnknown')
  expect(t.remote.pendingDialog(1, HOST, LANE, 'replayed')).toMatchObject({ ageUnknown: true })
  expect(t.remote.pendingDialog(1, HOST, LANE, 'untimed')).not.toHaveProperty('ageUnknown')
  t.snapshot([])
  t.live(dialog('fresh', 5_000))
  expect(t.remote.pendingDialog(1, HOST, LANE, 'fresh')).not.toHaveProperty('ageUnknown')
  t.remote.clear()
})

it('respond with a pinned fence sends without replay, and refuses a changed fence unsent', async () => {
  const t = lanes(CLIENT)
  const opening = t.remote.open(t.window, HOST, LANE)
  t.snapshot([dialog('d')])
  const info = await opening
  t.send.mockClear()
  const response = { type: 'extension_ui_response', id: 'd', confirmed: true } as const
  await t.remote.respond(1, info.sessionId, response, { replay: false, fence: 7 })
  expect(t.send).toHaveBeenCalledExactlyOnceWith(
    { type: 'extension_ui_response', response },
    LANE,
    7,
    { replay: false },
  )
  t.send.mockClear()
  await expect(
    t.remote.respond(1, info.sessionId, response, { replay: false, fence: 6 }),
  ).rejects.toThrow()
  expect(t.send).not.toHaveBeenCalled()
  t.remote.clear()
})
