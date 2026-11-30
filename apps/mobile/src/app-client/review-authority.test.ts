import { randomUUID } from 'node:crypto'
import { expect, it, vi } from 'vitest'
import type { ConfirmInfo } from '@phosphor/shared/ops'
import type { MobileConnection } from '../data/host-transport'
import type { MobileLaneStream } from '../data/lane-view'
import { machineApprovals } from '../native/approvals/machine'
import { laneActions } from '../data/lane-actions'
const request = {
  type: 'extension_ui_request',
  method: 'confirm',
  id: 'q',
  title: 'Phosphor: Stop',
  message: 'Stop this lane',
} as const
const review: ConfirmInfo = {
  confirmId: randomUUID(),
  dialogId: 'q',
  op: 'lane.stop',
  digest: 'a'.repeat(64),
  title: request.title,
  message: request.message,
  items: [{ hostId: null, op: 'lane.stop', ids: ['lane'], labels: ['Lane'] }],
  expiresAt: Date.now() + 60_000,
  state: 'pending',
  origin: { kind: 'machine', label: 'Test' },
}
function wire() {
  const id = randomUUID(),
    clientId = randomUUID(),
    laneId = randomUUID(),
    control = { fence: 10, controller: { clientId } }
  const data = (info: ConfirmInfo) => ({ status: 'ok', text: '', applies: 'now', data: info })
  const send = vi.fn(async () => ({
      status: 'done',
      data: data({ ...review, state: 'approved' }),
    })),
    inspect = Promise.withResolvers<void>()
  const conn = {
    snapshot: () => ({
      state: 'ready',
      ops: true,
      capabilities: ['sessions.read', 'sessions.control'],
      lanes: [{ laneId, control }],
    }),
    incarnation: () => ({ generation: 1 }),
    send,
    call: vi.fn(async () => {
      await inspect.promise
      return { ok: true, data: data(review) }
    }),
  } as unknown as MobileConnection
  let current = conn
  const approvals = machineApprovals(() => current, Date.now),
    stream = {
      hostId: id,
      laneId,
      current: () => true,
      respond: async (_: unknown, write: (r: typeof request, i: ConfirmInfo) => Promise<void>) =>
        write(request, review),
    } as unknown as MobileLaneStream
  const a = laneActions({
    hostId: id,
    laneId,
    clientId,
    label: () => id,
    now: Date.now,
    connection: () => current,
    stream: () => stream,
    approvals,
  })
  return {
    id,
    a,
    approvals,
    inspect,
    send,
    control,
    replace: () => {
      current = { ...conn }
    },
  }
}
it.each(['release-reacquire', 'leave-screen', 'replace-host', 'unchanged'])(
  'lane decision during inspect: %s',
  async (mode) => {
    const t = wire()
    let visible = true
    const outcome = t.a.respond(
      { type: 'extension_ui_response', id: request.id, confirmed: true },
      () => {
        if (!visible) throw Error('Left review')
      },
    )
    if (mode === 'release-reacquire') t.control.fence += 2
    if (mode === 'leave-screen') visible = false
    if (mode === 'replace-host') t.replace()
    t.inspect.resolve()
    if (mode === 'unchanged') {
      await outcome
      expect(t.send).toHaveBeenCalledTimes(1)
      expect(t.send.mock.calls[0]).toContain(10)
    } else {
      await expect(outcome).rejects.toThrow()
      expect(t.send).not.toHaveBeenCalled()
    }
  },
)
it.each(['leave-screen', 'replace-host', 'unchanged'])(
  'machine decision during inspect: %s',
  async (mode) => {
    const t = wire()
    let visible = true
    const outcome = t.approvals.decide(t.id, review, true, () => {
      if (!visible) throw Error('Left review')
    })
    if (mode === 'leave-screen') visible = false
    if (mode === 'replace-host') t.replace()
    t.inspect.resolve()
    if (mode === 'unchanged') {
      await outcome
      expect(t.send).toHaveBeenCalledTimes(1)
    } else {
      await expect(outcome).rejects.toThrow()
      expect(t.send).not.toHaveBeenCalled()
    }
  },
)
