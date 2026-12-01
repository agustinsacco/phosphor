import { randomUUID } from 'node:crypto'
import { expect, it, vi } from 'vitest'
import type { FrameSocket } from '@phosphor/shared/host-protocol'
import { createLoopbackPair } from '@phosphor/shared/host-protocol-testing'
import { createMobileHost, webCryptoIdentity } from './host-transport'
import { disposals, lifecycle, enrolled, link } from '../../test/__fixtures__/mobile-host-fixture'

function setup(
  options: { endpoint?: string; wrongProof?: boolean; initiallyActive?: boolean } = {},
) {
  const t = enrolled()
  const app = lifecycle()
  app.set(options.initiallyActive ?? true)
  const { frames, pairs, delivery, socket, issueGrant } = link(t)
  const adapter = createMobileHost({
    machine: { ...t.machine, endpoint: options.endpoint ?? t.machine.endpoint },
    session: t.session,
    identity: options.wrongProof
      ? { ...webCryptoIdentity, verify: () => false }
      : webCryptoIdentity,
    lifecycle: app,
    socket,
    issueGrant,
    changed: () => {},
  })
  disposals.push(adapter.dispose)
  const state = () => adapter.connection()?.snapshot().state
  const ready = () => vi.waitFor(() => expect(state()).toBe('ready'), { timeout: 2500 })
  return { ...t, adapter, app, state, ready, issueGrant, socket, pairs, frames, delivery }
}
const createLane = {
  type: 'lane.create',
  repositoryId: '0123456789abcdef',
  worktree: null,
} as const

it.each([
  'https://public.example.com',
  'http://fixture.tail.ts.net',
  'https://user@fixture.ts.net',
  'https://fixture.ts.net/path',
  'https://999.999',
])('blocks %s before grants or sockets', (endpoint) => {
  const t = setup({ endpoint })
  expect(t.state()).toBe('no-address')
  expect(t.issueGrant).not.toHaveBeenCalled()
  expect(t.socket).not.toHaveBeenCalled()
})

it('never exposes Host data when the ready proof fails', async () => {
  const t = setup({ wrongProof: true })
  await vi.waitFor(() => expect(t.state()).toBe('wrong-machine'))
  expect(t.frames[0]?.map((f) => f.type)).toEqual(['auth'])
  expect(await t.adapter.connection()!.send(createLane)).toMatchObject({ status: 'not-sent' })
})

it.each(['session', 'key', 'expiration', 'endpoint'] as const)(
  'rejects mismatched %s before opening a socket',
  async (field) => {
    const t = setup({ initiallyActive: false })
    const grant = t.grant(field === 'session' ? { sid: randomUUID() } : undefined)
    t.issueGrant.mockResolvedValue({
      ...grant,
      expiresAt: field === 'expiration' ? new Date(0).toISOString() : grant.expiresAt,
      host: {
        ...grant.host,
        publicKey: field === 'key' ? 'A'.repeat(43) : grant.host.publicKey,
        endpoint: field === 'endpoint' ? 'https://different.ts.net' : grant.host.endpoint,
      },
    })
    t.app.set(true)
    await vi.waitFor(() =>
      expect(t.adapter.connection()?.snapshot().lastError).toBe('grant-refused'),
    )
    expect(t.socket).not.toHaveBeenCalled()
  },
)

it('after a lost ack retries the identical fenced command once, never an unreceipted call', async () => {
  const t = setup()
  await t.ready()
  expect(t.socket).toHaveBeenCalledWith('wss://fixture.tail.ts.net:47615/v1/stream')
  const c = t.adapter.connection()!
  const lane = await c.send(createLane)
  if (lane.status !== 'done') throw new Error('Fixture lane not created')
  t.delivery.drop = (f) => f.type === 'receipt' || f.type === 'result'
  const sent = c.send({ type: 'prompt', message: 'Fixture prompt' }, lane.laneId, lane.fence)
  const read = c.call('lane.state', { laneId: lane.laneId })
  await vi.waitFor(() => expect(t.host.executions()).toBe(1))
  const command = t.frames[0]!.find((f) => f.type === 'command' && f.op.type === 'prompt')
  if (command?.type !== 'command') throw new Error('Prompt was not sent')
  expect(command).toMatchObject({ laneId: lane.laneId, fence: 1 })
  t.pairs[0]!.sever()
  expect(await read).toMatchObject({ ok: false })
  t.delivery.drop = () => false
  expect(await sent).toMatchObject({
    status: 'done',
    requestId: command.requestId,
  })
  expect(t.frames[1]!.filter((f) => f.type === 'command' || f.type === 'call')).toEqual([command])
  expect(t.host.executions()).toBe(1)
})

it('background resolves uncertainty; resume hydrates from the Host without replaying', async () => {
  const t = setup()
  await t.ready()
  const c = t.adapter.connection()!
  t.delivery.drop = (f) => f.type === 'receipt'
  const pending = c.send(createLane)
  await vi.waitFor(() => expect(c.snapshot().lanes).toHaveLength(1))
  t.app.set(false)
  expect(t.adapter.connection()).toBeNull()
  expect(await pending).toMatchObject({ status: 'unknown' })
  expect(await c.send(createLane)).toMatchObject({ status: 'not-sent' })
  t.app.set(true)
  await t.ready()
  await vi.waitFor(() => expect(t.adapter.connection()!.snapshot().lanes).toHaveLength(1))
  expect(t.frames[1]!.map((f) => f.type)).toEqual(['auth', 'subscribe'])
  expect(t.issueGrant).toHaveBeenCalledTimes(2)
})

it('a protocol close retries status only, then a terminal unknown is never replayed', async () => {
  const t = setup()
  await t.ready()
  // Disconnect with the outbound command still in the transport buffer. Only the Host
  // knows that it never arrived: its authoritative status reply will be unknown.
  t.pairs[0]!.pause()
  const pending = t.adapter.connection()!.send(createLane)
  t.pairs[0]!.server.close(4400, 'Bad frame')
  const receipt = await pending
  expect(receipt.status).toBe('unknown')
  expect(t.frames[1]!.filter((f) => f.type === 'command' || f.type === 'receipt-status')).toEqual([
    { type: 'receipt-status', requestId: receipt.requestId },
  ])
  t.pairs[1]!.sever()
  await vi.waitFor(() => expect(t.frames[2]?.map((f) => f.type)).toEqual(['auth', 'subscribe']), {
    timeout: 2500,
  })
  expect(t.adapter.connection()!.snapshot().lanes).toEqual([])
})

it('a reconnect grant for another account cannot carry pending work across sessions', async () => {
  const t = setup()
  await t.ready()
  t.delivery.drop = (f) => f.type === 'receipt'
  const pending = t.adapter.connection()!.send(createLane)
  await vi.waitFor(() => expect(t.adapter.connection()!.snapshot().lanes).toHaveLength(1))
  t.issueGrant.mockResolvedValue(t.grant({ sub: randomUUID() }))
  t.pairs[0]!.sever()
  expect(await pending).toMatchObject({ status: 'unknown' })
  expect(t.adapter.connection()?.snapshot().lastError).toBe('grant-refused')
  expect(t.socket).toHaveBeenCalledTimes(1)
})

it('dispose closes a late socket without authenticating and ignores later foreground events', async () => {
  const t = setup({ initiallyActive: false })
  const pair = createLoopbackPair()
  const send = vi.spyOn(pair.client, 'send')
  let resolve!: (socket: FrameSocket) => void
  t.socket.mockImplementationOnce(
    () =>
      new Promise((r) => {
        resolve = r
      }),
  )
  t.app.set(true)
  await vi.waitFor(() => expect(t.socket).toHaveBeenCalledTimes(1))
  t.adapter.dispose()
  resolve(pair.client)
  t.app.set(true)
  await vi.waitFor(() => expect(pair.client.isOpen()).toBe(false))
  expect(send).not.toHaveBeenCalled()
  expect(t.adapter.connection()).toBeNull()
  expect(t.issueGrant).toHaveBeenCalledTimes(1)
})
