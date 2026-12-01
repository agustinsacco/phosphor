import { afterEach, expect, it, vi } from 'vitest'
import type { ClientFrame, LaneSummary } from '@phosphor/shared/host-protocol'
import type { ExtensionUIRequest } from '@phosphor/shared/rpc'
import type { createHostConnection, LaneFrame } from './connection'
import { opsRun } from './ops'
import { createLaneProjection } from './projection'
import { createRemoteLanes } from './remote-lanes'
import { createRequests } from './requests'

// Defaults Desktop and the PWA rely on. Opt-in trusted-review options must leave these unchanged.

afterEach(() => vi.useRealTimers())

function requests(write = vi.fn((_frame: ClientFrame) => true)) {
  const ports = { now: Date.now, write, later: setTimeout, canReplay: () => true }
  return { write, requests: createRequests({ ...ports, changed() {}, transportFailed() {} }) }
}

it('characterize: a public command survives a disconnect and reconnect resends the same frame', () => {
  vi.useFakeTimers()
  const t = requests()
  const frame = {
    type: 'command',
    requestId: 'approve',
    op: { type: 'ops.run', op: 'confirm.approve', args: { confirmId: 'c' } },
  } satisfies ClientFrame
  const settled = vi.fn()
  t.requests.track(frame, settled)
  t.requests.disconnect(1000)
  expect(settled).not.toHaveBeenCalled()
  t.requests.prepareReplay()
  t.requests.flushReplay()
  expect(t.write).toHaveBeenCalledExactlyOnceWith(frame)
  t.requests.close()
  expect(settled).toHaveBeenCalledExactlyOnceWith({ requestId: 'approve', status: 'unknown' })
})

it('characterize: a write op is one laneless, unfenced command with no other send arguments', async () => {
  const send = vi.fn(async () => ({
    requestId: 'r',
    status: 'done' as const,
    data: { status: 'ok', text: 'Done', applies: 'now' },
  }))
  const request = { op: 'lane.stop', args: { ref: 'lane' } }
  await opsRun({ send, call: vi.fn() }, request, { write: true })
  expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'ops.run', ...request })
})

const dialog = (id: string, timeout?: number): ExtensionUIRequest => ({
  type: 'extension_ui_request',
  id,
  method: 'confirm',
  title: 'Continue?',
  message: 'Scripted question',
  ...(timeout === undefined ? {} : { timeout }),
})

it('characterize: the projection lists dialogs as requests and times restored and live alike', () => {
  let now = 1_000
  const projection = createLaneProjection({ now: () => now, overflow() {} })
  projection.apply({ kind: 'extension-ui', request: dialog('a', 500) })
  projection.apply({ kind: 'extension-ui', request: dialog('b') })
  expect(projection.view().dialogs).toEqual([dialog('a', 500), dialog('b')])
  now = 1_500
  expect(projection.view().dialogs).toEqual([dialog('b')])
})

const LANE = '11111111-2222-4333-8444-555555555555'
const HOST = '33333333-3333-4333-8333-333333333333'

function lanes() {
  const summary = { laneId: LANE, activity: 'idle', control: { fence: 7, controller: null } }
  let receive: (frame: LaneFrame) => void = () => {}
  const send = vi.fn(async () => ({ requestId: 'r', status: 'done' as const }))
  const c = {
    snapshot: () => ({
      state: 'ready',
      capabilities: ['sessions.read', 'sessions.control'],
      lanes: [summary],
    }),
    incarnation: () => ({ generation: 1 }),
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
  const window = { id: 1, destroyed: () => false, send: vi.fn() }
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
  return { remote, window, send, snapshot }
}

it('characterize: respond sends one fenced extension_ui_response with the summary fence', async () => {
  const t = lanes()
  const opening = t.remote.open(t.window, HOST, LANE)
  t.snapshot([dialog('d')])
  const info = await opening
  t.send.mockClear()
  const response = { type: 'extension_ui_response', id: 'd', confirmed: true } as const
  await t.remote.respond(1, info.sessionId, response)
  expect(t.send).toHaveBeenCalledExactlyOnceWith(
    { type: 'extension_ui_response', response },
    LANE,
    7,
  )
  t.remote.clear()
})
