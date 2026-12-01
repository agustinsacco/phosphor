import { randomUUID } from 'node:crypto'
import { expect, it, vi } from 'vitest'
import type { ConfirmInfo } from '@phosphor/shared/ops'
import type { MobileConnection } from '../../data/host-transport'
import { machineApprovals } from './machine'

const HOST = 'host'
const EXPIRES = Date.now() + 60_000
const info = (change: Partial<ConfirmInfo> = {}): ConfirmInfo => ({
  confirmId: '22222222-2222-4222-8222-222222222222',
  op: 'lane.stop',
  digest: 'a'.repeat(64),
  title: 'Phosphor: Stop',
  message: 'Stop this lane',
  items: [{ hostId: null, op: 'lane.stop', ids: ['lane'], labels: ['Lane'] }],
  expiresAt: EXPIRES,
  state: 'pending',
  origin: { kind: 'machine', label: 'Studio' },
  ...change,
})
/** What the parser returns: the confirm frame's members plus its status. */
const parsed = (value: ConfirmInfo) => ({ ...value, status: 'confirm' })
const ok = (data: unknown) => ({ status: 'ok', text: '', applies: 'now', data })

function wire(options: { reads?: unknown[]; settled?: unknown; caps?: string[] } = {}) {
  const reads = [...(options.reads ?? [info()])]
  const call = vi.fn(async (_method: string, _params: unknown) => ({
    ok: true,
    data: ok(reads.length > 1 ? reads.shift() : reads[0]),
  }))
  const send = vi.fn(async (_op: unknown) => ({
    requestId: randomUUID(),
    status: 'done',
    data: ok(options.settled ?? info({ state: 'approved' })),
  }))
  const connection = {
    snapshot: () => ({
      state: 'ready',
      ops: true,
      capabilities: options.caps ?? ['sessions.read', 'sessions.control'],
      lanes: [],
    }),
    incarnation: () => ({ generation: 1 }),
    call,
    send,
  } as unknown as MobileConnection
  return { approvals: machineApprovals(() => connection, Date.now), call, send }
}

it('characterize: inspect reads confirm.info over a call and refuses what it cannot read', async () => {
  const t = wire()
  await expect(t.approvals.inspect(HOST, { confirmId: info().confirmId })).resolves.toEqual(
    parsed(info()),
  )
  expect(t.call).toHaveBeenCalledExactlyOnceWith('ops.run', {
    op: 'confirm.info',
    args: { confirmId: info().confirmId },
  })
  const unreadable = wire({ reads: [{ ...info(), state: 'later' }] })
  await expect(unreadable.approvals.inspect(HOST, { dialogId: 'd' })).rejects.toThrow(
    'Unreadable approval.',
  )
})

it('characterize: list keeps pending, unexpired asks that no agent raised', async () => {
  const pending = info()
  const t = wire({
    reads: [
      [
        pending,
        info({ confirmId: randomUUID(), state: 'approved' }),
        info({ confirmId: randomUUID(), expiresAt: Date.now() - 1 }),
        info({ confirmId: randomUUID(), origin: { kind: 'agent', label: 'Lane' } }),
      ],
    ],
  })
  await expect(t.approvals.list(HOST)).resolves.toEqual([parsed(pending)])
})

it('characterize: decide re-reads confirm.info and verifies the settled state', async () => {
  const t = wire()
  await expect(t.approvals.decide(HOST, info(), true)).resolves.toMatchObject({
    state: 'approved',
  })
  expect(t.call).toHaveBeenCalledOnce()
  expect(t.send).toHaveBeenCalledOnce()
  expect(t.send.mock.calls[0]?.[0]).toEqual({
    type: 'ops.run',
    op: 'confirm.approve',
    args: { confirmId: info().confirmId },
  })

  const changed = wire({ reads: [info({ digest: 'b'.repeat(64) })] })
  await expect(changed.approvals.decide(HOST, info(), true)).rejects.toThrow(
    'Approval is no longer current.',
  )
  expect(changed.send).not.toHaveBeenCalled()

  const unsettled = wire({ settled: info({ state: 'pending' }) })
  await expect(unsettled.approvals.decide(HOST, info(), false)).rejects.toThrow(
    'Decision not confirmed. Check the current approval.',
  )
})

it('characterize: a relay batch is never approved here, but it can be denied', async () => {
  const relay = info({
    items: [
      {
        hostId: randomUUID(),
        confirmId: randomUUID(),
        digest: 'c'.repeat(64),
        op: 'lane.stop',
        ids: [],
        labels: [],
      },
    ],
  })
  const t = wire({ reads: [relay], settled: { ...relay, state: 'denied' } })
  await expect(t.approvals.decide(HOST, relay, true)).rejects.toThrow(
    'Review each target on its Host.',
  )
  expect(t.send).not.toHaveBeenCalled()
  await expect(t.approvals.decide(HOST, relay, false)).resolves.toMatchObject({ state: 'denied' })
  expect(t.send).toHaveBeenCalledOnce()
})

it('characterize: a decision needs sessions.control on a ready connection', async () => {
  const t = wire({ caps: ['sessions.read'] })
  await expect(t.approvals.decide(HOST, info(), false)).rejects.toThrow(
    'Machine approvals unavailable.',
  )
  expect(t.send).not.toHaveBeenCalled()
})

it('regression: machine approvals use the shared confirm parser, so a non-string reason is unreadable', async () => {
  const t = wire({ reads: [{ ...info(), reason: 42 }] })
  await expect(t.approvals.inspect(HOST, { confirmId: info().confirmId })).rejects.toThrow(
    'Unreadable approval.',
  )
})

it('regression: a machine decision is sent once with replay off, so a reconnect cannot resend it', async () => {
  const t = wire()
  await t.approvals.decide(HOST, info(), true)
  expect(t.send).toHaveBeenCalledExactlyOnceWith(
    { type: 'ops.run', op: 'confirm.approve', args: { confirmId: info().confirmId } },
    undefined,
    undefined,
    { replay: false },
  )
})
