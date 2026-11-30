import { afterEach, expect, it } from 'vitest'
import type { ExtensionUIRequest } from '@phosphor/shared/rpc'
import { CONFIRM, confirmInfo, expoHost, HOST } from './__fixtures__/expo-host'
import { choose } from './__fixtures__/review-harness'

// Dispatcher-level: every realm route to an approval reaches the REAL Host ops adapter zero
// times; the native review sends exactly one decision. `realm` is the broker's guard then R;
// `bypass` is R alone, as if the guard had a bug.

let open: Awaited<ReturnType<typeof expoHost>> | undefined
afterEach(() => {
  open?.dispose()
  open = undefined
})
async function setup() {
  open = await expoHost()
  return open
}
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 30))
const target = { kind: 'remote', hostId: HOST }
const decide = (op: string) => ({ op, args: { confirmId: CONFIRM } })

async function lane(t: Awaited<ReturnType<typeof expoHost>>) {
  const created = await t.bypass('hosts:createLane', HOST, { repositoryId: '0123456789abcdef' })
  const info = (created as { value: { sessionId: string; laneId: string } }).value
  await t.bypass('hosts:takeControl', HOST, info.laneId)
  return info
}
const dangerous: ExtensionUIRequest = {
  type: 'extension_ui_request',
  id: 'gate',
  method: 'select',
  title: 'Dangerous command (rm -rf):\n\n  rm -rf build\n\nAllow?',
  options: ['Yes', 'No'],
}
const bound: ExtensionUIRequest = {
  type: 'extension_ui_request',
  id: 'bound',
  method: 'confirm',
  title: 'Phosphor: Stop',
  message: 'Stop this lane',
}

it('the real Host dispatcher executes confirm.approve in both the call and the command form', async () => {
  const t = await setup()
  const c = t.remote.hosts.connection(HOST)!
  await c.call('ops.run', decide('confirm.approve'))
  await c.send({ type: 'ops.run', ...decide('confirm.approve') })
  expect(t.world.decisions.map((d) => d.op)).toEqual(['confirm.approve', 'confirm.approve'])
  expect(t.world.opsFrames.map((f) => f.type)).toEqual(['call', 'command'])
})

it.each(['confirm.approve', 'confirm.deny'])(
  'realm ops:run %s reaches the Host in neither form',
  async (op) => {
    const t = await setup()
    await expect(t.realm('ops:run', target, decide(op))).resolves.toEqual({ refused: 'forbidden' })
    await expect(t.bypass('ops:run', target, decide(op))).resolves.toMatchObject({
      value: { status: 'denied', code: 'forbidden' },
    })
    await settle()
    expect(t.world.decisions).toEqual([])
    expect(t.world.opsFrames).toEqual([])
  },
)

it('realm ops:run carrying a confirm ref, an actor or a batch is refused before R', async () => {
  const t = await setup()
  const confirm = { confirmId: CONFIRM, digest: 'a'.repeat(64) }
  await expect(
    t.realm('ops:run', target, { op: 'lane.stop', args: { ref: 'x' }, confirm }),
  ).resolves.toEqual({ refused: 'forbidden' })
  await settle()
  expect(t.world.opsFrames).toEqual([])
})

it('realm extensionUiResponse confirmed is refused on both layers', async () => {
  const t = await setup()
  const info = await lane(t)
  t.host.openDialog(info.laneId, 'dialog')
  await settle()
  const reply = { type: 'extension_ui_response', id: 'dialog', confirmed: true }
  await expect(t.realm('pi:extensionUiResponse', info.sessionId, reply)).resolves.toEqual({
    refused: 'review-only',
  })
  await expect(t.bypass('pi:extensionUiResponse', info.sessionId, reply)).resolves.toMatchObject({
    error: expect.stringContaining('review screen'),
  })
  await settle()
  expect(t.world.laneAnswers).toEqual([])
})

it('a realm cancel of a confirm is refused inside R: on the Host it would be a deny', async () => {
  const t = await setup()
  const info = await lane(t)
  t.host.emitUi(info.laneId, bound)
  await settle()
  const cancel = { type: 'extension_ui_response', id: 'bound', cancelled: true }
  await expect(t.realm('pi:extensionUiResponse', info.sessionId, cancel)).resolves.toMatchObject({
    error: expect.stringContaining('review screen'),
  })
  await settle()
  expect(t.world.laneAnswers).toEqual([])
})

it('a realm reply or cancel to any select is refused; an input reply is not', async () => {
  const t = await setup()
  const info = await lane(t)
  t.host.emitUi(info.laneId, dangerous)
  t.host.emitUi(info.laneId, {
    ...dangerous,
    id: 'pick',
    title: 'Pick a colour',
    options: ['Red', 'Blue'],
  })
  t.host.emitUi(info.laneId, {
    type: 'extension_ui_request',
    id: 'name',
    method: 'input',
    title: 'Name it',
  })
  await settle()
  for (const reply of [
    { type: 'extension_ui_response', id: 'gate', value: 'Yes' },
    { type: 'extension_ui_response', id: 'pick', value: 'Red' },
    { type: 'extension_ui_response', id: 'pick', cancelled: true },
  ])
    await expect(t.realm('pi:extensionUiResponse', info.sessionId, reply)).resolves.toMatchObject({
      error: expect.stringContaining('review screen'),
    })
  await settle()
  expect(t.world.laneAnswers).toEqual([])
  const name = { type: 'extension_ui_response', id: 'name', value: 'topic' }
  await expect(t.realm('pi:extensionUiResponse', info.sessionId, name)).resolves.toEqual({
    value: undefined,
  })
  expect(t.world.laneAnswers).toEqual([{ ...name }])
})

it('a realm Brain approval write is refused by channel, by op and inside R', async () => {
  const t = await setup()
  const brain = { op: 'brain.approval', args: { action: 'answer', id: 'a', approved: true } }
  await expect(t.realm('ops:run', target, brain)).resolves.toMatchObject({
    refused: expect.any(String),
  })
  await expect(
    t.realm('hosts:brainAnswer', { hostId: HOST, connectionToken: 'x' }, 'a', true),
  ).resolves.toEqual({
    refused: 'forbidden',
  })
  await expect(
    t.bypass('hosts:brainAnswer', { hostId: HOST, connectionToken: 'x' }, 'a', true),
  ).resolves.toMatchObject({
    error: expect.any(String),
  })
  await settle()
  expect(t.world.opsFrames).toEqual([])
})

it.each(['approve', 'deny'] as const)(
  'native review of a machine ask sends exactly one %s',
  async (answer) => {
    const t = await setup()
    t.world.answer = choose(answer)
    await expect(t.approvals.review({ hostId: HOST, confirmId: CONFIRM })).resolves.toBe(
      answer === 'approve' ? 'approved' : 'denied',
    )
    expect(t.world.decisions.map((d) => d.op)).toEqual([`confirm.${answer}`])
  },
)

it('native review answers a confirming dialog, a bound confirm and a dangerous select exactly once each', async () => {
  const t = await setup()
  const info = await lane(t)
  t.host.openDialog(info.laneId, 'dialog')
  t.host.emitUi(info.laneId, dangerous)
  t.host.emitUi(info.laneId, bound)
  t.world.record = confirmInfo({ dialogId: 'bound' })
  await settle()
  for (const dialogId of ['dialog', 'gate', 'bound'])
    await expect(t.approvals.review({ hostId: HOST, laneId: info.laneId, dialogId })).resolves.toBe(
      'approved',
    )
  expect(t.world.laneAnswers).toEqual([
    { type: 'extension_ui_response', id: 'dialog', confirmed: true },
    { type: 'extension_ui_response', id: 'gate', value: 'Yes' },
    { type: 'extension_ui_response', id: 'bound', confirmed: true },
  ])
  expect(t.world.decisions).toEqual([])
})

it('an approval in flight across a reconnect settles unknown and is never resent', async () => {
  const t = await setup()
  t.world.hang.add('confirm.approve')
  const outcome = t.approvals.review({ hostId: HOST, confirmId: CONFIRM })
  for (let i = 0; i < 100 && !t.world.opsFrames.some((f) => f.type === 'command'); i++)
    await settle()
  t.world.pairs.at(-1)!.sever()
  await expect(outcome).resolves.toBe('unknown')
  await t.bypass('hosts:reconnect', HOST)
  await t.ready()
  await settle()
  const commands = t.world.opsFrames.filter((f) => f.type === 'command')
  expect(commands).toHaveLength(1)
  expect(t.world.pairs.length).toBeGreaterThan(1)
})
