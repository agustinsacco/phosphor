import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { expect, it, vi } from 'vitest'
import { createMobileClient } from './mobile-client'
import { webCryptoIdentity } from './host-transport'
import { disposals, enrolled, link, lifecycle } from '../../test/__fixtures__/mobile-host-fixture'
import type { ConfirmInfo } from '@phosphor/shared/ops'

function setup(caps?: Parameters<typeof enrolled>[0], identity = webCryptoIdentity) {
  const fixture = enrolled(caps),
    app = lifecycle(),
    wire = link(fixture),
    machine = { ...fixture.machine, label: 'Fixture' },
    { id } = machine
  const client = createMobileClient({
    session: fixture.session,
    identity,
    lifecycle: app,
    socket: wire.socket,
    issueGrant: wire.issueGrant,
  })
  disposals.push(client.dispose)
  client.setMachines([machine])
  const state = client.getSnapshot
  const ready = () => vi.waitFor(() => expect(state().hosts[0]?.view?.repositories).toHaveLength(1))
  const create = () => client.createLane(id, { repositoryId: '0123456789abcdef' })
  async function open() {
    await ready()
    const laneId = await create()
    client.selectLane(id, laneId)
    await vi.waitFor(() => expect(state().lane?.projection).toBeTruthy())
    return { laneId, lane: client.lane(id, laneId) }
  }
  return { ...fixture, ...wire, app, machine, id, client, state, ready, open, create }
}

it('hydrates selected lanes, applies turns, dialogs and attention, and fences the next command', async () => {
  const t = setup(),
    { laneId, lane } = await t.open(),
    listener = vi.fn(),
    off = t.client.subscribe(listener)
  t.host.openDialog(laneId, 'choice')
  await vi.waitFor(() => expect(t.state().lane?.approvals[0]?.request.id).toBe('choice'))
  expect(t.state().attention[0]).toMatchObject({ hostId: t.id, laneId, kind: 'needs-input' })
  await lane.respond({ type: 'extension_ui_response', id: 'choice', confirmed: false })
  await expect(
    lane.respond({ type: 'extension_ui_response', id: 'choice', confirmed: true }),
  ).rejects.toThrow('no longer pending')
  await lane.releaseControl()
  await lane.takeControl()
  await lane.send('run')
  expect(t.frames[0]).toContainEqual(
    expect.objectContaining({
      type: 'command',
      laneId,
      fence: 3,
      op: { type: 'prompt', message: 'run' },
    }),
  )
  await vi.waitFor(() => expect(t.state().lane?.projection?.messages[0]?.role).toBe('assistant'))
  expect(await lane.subagents()).toEqual({ entries: [], leafId: null })
  const next = await t.create()
  t.client.selectLane(t.id, next)
  await vi.waitFor(() => expect(t.state().lane?.projection?.messages).toEqual([]))
  t.host.emitTurn(laneId)
  expect(t.state().lane?.laneId).toBe(next)
  t.client.selectLane(t.id, laneId)
  await vi.waitFor(() => expect(t.state().lane?.projection?.messages.length).toBe(2))
  expect(listener).toHaveBeenCalled()
  off()
  listener.mockClear()
  t.client.clearLane()
  expect(listener).not.toHaveBeenCalled()
})

it('a disconnected prompt settles across reconnect without repeating the turn', async () => {
  const t = setup(),
    { lane, laneId } = await t.open()
  t.delivery.drop = (f) => f.type === 'receipt'
  const send = lane.send('once')
  await vi.waitFor(() => expect(t.host.executions()).toBe(1))
  t.pairs[0]!.sever()
  t.delivery.drop = () => false
  await send
  await vi.waitFor(() => expect(t.state().lane?.projection?.messages).toHaveLength(1))
  expect(t.host.executions()).toBe(1)
  const prompts = t.frames.flat().filter((f) => f.type === 'command' && f.op.type === 'prompt')
  expect(prompts).toHaveLength(2)
  expect(prompts[1]).toEqual(prompts[0])
  expect(t.state().lane?.laneId).toBe(laneId)
})

it('drops private state on suspension, refuses revoked capability, and reloads the selected lane on return', async () => {
  const t = setup(),
    { laneId, lane } = await t.open()
  t.host.openDialog(laneId)
  await vi.waitFor(() => expect(t.state().lane?.approvals).toHaveLength(1))
  t.app.set(false)
  await vi.waitFor(() => expect(t.state().hosts[0]?.view).toBeNull())
  expect(t.state().lane?.projection).toBeNull()
  expect(t.state().attention).toEqual([])
  t.issueGrant.mockImplementation(async () => t.grant({ caps: ['sessions.read'] }))
  t.app.set(true)
  await vi.waitFor(() => expect(t.state().lane?.approvals).toHaveLength(1))
  await expect(lane.send('no')).rejects.toThrow()
  expect(t.host.executions()).toBe(0)
  await expect(lane.changes()).rejects.toThrow()
  expect(t.frames[1]!.some((f) => f.type === 'call' || f.type === 'command')).toBe(false)
  t.client.dispose()
  expect(t.state().hosts).toEqual([])
  expect(t.state().lane).toBeNull()
  await expect(lane.send('signed out')).rejects.toThrow()
})

it('separate accounts have disjoint stores; replacement invalidates bound actions and cannot carry content', async () => {
  const a = setup(),
    b = setup(),
    { lane, laneId } = await a.open()
  await b.ready()
  expect(b.state().hosts[0]!.view!.lanes).toHaveLength(0)
  a.host.emitTurn(laneId)
  await vi.waitFor(() => expect(a.state().lane?.projection?.messages).toHaveLength(1))
  expect(b.state().lane).toBeNull()
  a.client.setMachines([{ ...a.machine, keyFingerprint: b.machine.keyFingerprint }])
  expect(a.state().lane).toBeNull()
  await expect(lane.send('old')).rejects.toThrow()
  await vi.waitFor(() => expect(a.state().hosts[0]!.view?.lastError).toBe('grant-refused'))
  expect(a.state().hosts[0]!.view!.lanes).toEqual([])
})

it('publishes timed live dialog expiry without another frame', async () => {
  const t = setup(),
    { laneId, lane } = await t.open(),
    request = {
      type: 'extension_ui_request',
      id: 'short',
      method: 'confirm',
      title: 'Now?',
      message: 'test',
      timeout: 250,
    } as const
  t.host.emitUi(laneId, request)
  await vi.waitFor(() => expect(t.state().lane?.approvals[0]?.expiresAt).toBeTypeOf('number'))
  await vi.waitFor(() => expect(t.state().lane?.approvals).toEqual([]))
  await expect(
    lane.respond({ type: 'extension_ui_response', id: 'short', confirmed: true }),
  ).rejects.toThrow('no longer pending')
})

it('re-reads exact approval before a receipted decision; changed digest, settled or expired means no mutation', async () => {
  const t = setup()
  let ask: ConfirmInfo = {
    confirmId: randomUUID(),
    digest: 'a'.repeat(64),
    op: 'lane.stop',
    state: 'pending',
    title: 'Stop',
    message: 'Stop this lane',
    origin: { kind: 'machine', label: 'Other' },
    expiresAt: Date.now() + 30_000,
    items: [{ hostId: null, op: 'lane.stop', ids: ['lane'], labels: ['Lane'] }],
  }
  const writes: string[] = []
  t.host.ops((req, _principal, write) => {
    if (write) writes.push(req.op)
    return {
      status: 'ok',
      applies: 'now',
      text: 'ok',
      data:
        req.op === 'confirm.list'
          ? [ask]
          : write
            ? { ...ask, state: req.op === 'confirm.deny' ? 'denied' : 'approved' }
            : ask,
    }
  })
  await t.ready()
  const api = t.client.resources.approvals
  const [shown] = await api.list(t.id)
  expect(shown?.expiresAt).toBe(ask.expiresAt)
  await api.decide(t.id, shown!, false)
  expect(writes).toEqual(['confirm.deny'])
  for (const patch of [
    { digest: 'b'.repeat(64) },
    { state: 'denied' as const },
    { expiresAt: Date.now() },
  ]) {
    ask = { ...shown!, ...patch }
    await expect(api.decide(t.id, shown!, true)).rejects.toThrow('no longer current')
  }
  expect(writes).toEqual(['confirm.deny'])
})

it('submits model, thinking and stream operations with the lane fence; invalid input never breaks the subscription', async () => {
  const t = setup(),
    { lane, laneId } = await t.open()
  await lane.setThinking('high')
  await vi.waitFor(() => expect(t.state().lane?.projection?.state?.thinkingLevel).toBe('high'))
  await lane.setModel('provider', 'model')
  expect(t.state().hosts[0]?.view?.lanes[0]?.model).toEqual({ provider: 'provider', id: 'model' })
  await lane.steer('steer')
  await lane.followUp('follow')
  await lane.abort()
  await lane.stop()
  await lane.send('resume on prompt')
  await lane.markRead()
  const frames = t.frames.flat().filter((f) => f.type === 'command' && f.laneId === laneId)
  expect(frames.filter((f) => f.type === 'command' && f.op.type === 'lane.resume')).toHaveLength(1)
  expect(frames.every((f) => f.type === 'command' && f.fence === 1)).toBe(true)
  await expect(lane.setModel('', 'bad')).rejects.toThrow()
  expect(t.pairs[0]?.client.isOpen()).toBe(true)
})

it('uses the bound approval deadline, not arrival plus timeout, and refuses a decision if its digest changes', async () => {
  const t = setup(),
    expiresAt = Date.now() + 60_000,
    confirmId = randomUUID()
  let digest = 'a'.repeat(64)
  t.host.ops(() => ({
    status: 'ok',
    applies: 'now',
    text: 'ok',
    data: {
      confirmId,
      digest,
      op: 'lane.stop',
      dialogId: 'q',
      state: 'pending',
      origin: { kind: 'agent', label: 'Agent' },
      items: [{ hostId: null, op: 'lane.stop', ids: [], labels: [] }],
      title: 'Phosphor: Stop',
      message: 'Review me',
      expiresAt,
    },
  }))
  const { lane, laneId } = await t.open()
  t.host.emitUi(laneId, {
    type: 'extension_ui_request',
    method: 'confirm',
    id: 'q',
    timeout: 100_000,
    title: 'Phosphor: Stop',
    message: 'Review me',
  })
  await vi.waitFor(() =>
    expect(t.state().lane?.approvals).toMatchObject([{ expiresAt, review: { digest, confirmId } }]),
  )
  digest = 'b'.repeat(64)
  await expect(
    lane.respond({ type: 'extension_ui_response', id: 'q', confirmed: true }),
  ).rejects.toThrow('no longer current')
  expect(
    t.frames.flat().some((f) => f.type === 'command' && f.op.type === 'extension_ui_response'),
  ).toBe(false)
})

it('projects validated resource answers, scoped file diffs and revision conflicts, uploads and inert artifact content', async () => {
  const t = setup([
      'sessions.read',
      'sessions.control',
      'workspaces.read',
      'workspaces.write',
      'artifacts.read',
    ]),
    { laneId, lane } = await t.open()
  const sha = '0'.repeat(64),
    html = '<script>test()</script>',
    item = {
      laneId,
      slug: 'doc',
      title: 'Doc',
      type: 'html',
      versions: [{ version: 1, title: 'Doc', createdAt: 0, bytes: html.length }],
    }
  t.resource.reply = (f) => {
    if (f.type === 'call') {
      const answers: Record<string, unknown> = {
        'files.list': { files: ['a.txt'] },
        'files.read': { binary: false, content: 'start', size: 5, revision: sha },
        'git.status': { status: { 'a.txt': ' M' }, branch: 'main', ahead: 0, behind: 0 },
        'git.diff': { diff: '+edited' },
        'artifacts.list': [item],
        'artifacts.read': { version: 1, content: html },
      }
      if (f.method in answers)
        return { type: 'result', id: f.id, ok: true, data: answers[f.method] }
    } else if (f.type === 'command') {
      const { op, requestId } = f
      if (op.type === 'files.write' && op.expected !== sha)
        return { type: 'receipt', receipt: { status: 'rejected', code: 'conflict', requestId } }
      const data =
        op.type === 'files.write'
          ? { revision: '1'.repeat(64), mtimeMs: 1 }
          : op.type === 'attachments.begin'
            ? { uploadId: 'f'.repeat(32) }
            : op.type === 'attachments.commit'
              ? { path: '/attachments/a.txt' }
              : undefined
      if (data !== undefined || op.type === 'attachments.chunk')
        return { type: 'receipt', receipt: { status: 'done', requestId, data } }
    }
  }
  expect(await lane.files()).toEqual(['a.txt'])
  expect(await lane.changes()).toEqual({ 'a.txt': ' M' })
  expect(await lane.diff('a.txt')).toBe('+edited')
  expect(await lane.file('a.txt')).toMatchObject({ content: 'start', revision: sha })
  expect(await lane.writeFile('a.txt', 'edited', sha)).toMatchObject({ revision: '1'.repeat(64) })
  await expect(lane.writeFile('a.txt', 'stale', '2'.repeat(64))).rejects.toThrow('changed-on-disk')
  await expect(lane.file('../other')).rejects.toThrow()
  expect(await lane.upload([{ name: 'a.txt', mime: 'text/plain', data: 'YQ==' }])).toEqual([
    '/attachments/a.txt',
  ])
  expect(
    t.frames.flat().filter((f) => f.type === 'command' && f.op.type.startsWith('attachments.')),
  ).toHaveLength(3)
  const [listing] = await t.client.resources.artifacts(t.id)
  expect(await t.client.resources.artifactPreview(t.id, listing!.key)).toEqual({
    kind: 'text',
    title: 'Doc',
    version: 1,
    text: html,
  })
})

it('attaches a lane terminal, acknowledges input, publishes output and drops ownership on navigation', async () => {
  const t = setup(['sessions.read', 'sessions.control', 'terminal']),
    { laneId } = await t.open(),
    terminalId = randomUUID(),
    epoch = '0123456789abcdef',
    api = t.client.resources.terminals
  let subscription = ''
  t.resource.reply = (f) => {
    if (f.type === 'command' && f.op.type === 'terminal.create')
      return {
        type: 'receipt',
        receipt: { status: 'done', laneId, requestId: f.requestId, data: { terminalId } },
      }
    if (f.type === 'subscribe' && f.topic === 'terminal') {
      subscription = f.id
      return {
        type: 'terminal.reset',
        id: f.id,
        terminalId,
        epoch,
        seq: 0,
        inputSeq: 0,
        data: '$ ',
        status: 'running',
      }
    }
    if (f.type === 'terminal.input')
      return { type: 'terminal.ack', terminalId, seq: f.seq, accepted: true }
  }
  const { ptyId } = await api.create(t.id, laneId, 80, 24),
    event = vi.fn(),
    off = api.subscribe(event)
  expect(await api.attach(ptyId)).toEqual({ scrollback: '$ ' })
  await api.write(ptyId, 'test\r')
  expect(t.frames[0]).toContainEqual({ type: 'terminal.input', seq: 1, terminalId, data: 'test\r' })
  t.pairs[0]!.server.send(
    JSON.stringify({
      type: 'terminal.output',
      id: subscription,
      terminalId,
      epoch,
      seq: 1,
      data: 'output',
    }),
  )
  await vi.waitFor(() => expect(event).toHaveBeenCalledWith(`pty:data:${ptyId}`, 'output'))
  off()
  t.client.clearLane()
  await expect(api.write(ptyId, 'late')).rejects.toThrow()
})

it('uploads and creates terminals through the identity when the runtime has no WebCrypto', async () => {
  const ptyUuid = randomUUID(),
    identity = {
      ...webCryptoIdentity,
      randomUUID: vi.fn(() => ptyUuid),
      randomHex: (length: number) => randomBytes(length).toString('hex'),
      sha256: vi.fn(async (bytes: Uint8Array) => createHash('sha256').update(bytes).digest()),
    },
    t = setup(['sessions.read', 'sessions.control', 'workspaces.write', 'terminal'], identity),
    { laneId, lane } = await t.open(),
    terminalId = randomUUID()
  t.resource.reply = (f) => {
    if (f.type !== 'command') return
    const { op, requestId } = f
    const data =
      op.type === 'attachments.begin'
        ? { uploadId: 'f'.repeat(32) }
        : op.type === 'attachments.commit'
          ? { path: '/attachments/a.txt' }
          : op.type === 'terminal.create'
            ? { terminalId }
            : undefined
    if (data !== undefined || op.type === 'attachments.chunk')
      return { type: 'receipt', receipt: { status: 'done', laneId, requestId, data } }
  }
  // Hermes: no globalThis.crypto at all once the (fixture) handshake is done.
  vi.stubGlobal('crypto', undefined)
  try {
    expect(await lane.upload([{ name: 'a.txt', mime: 'text/plain', data: 'YQ==' }])).toEqual([
      '/attachments/a.txt',
    ])
    expect(identity.sha256).toHaveBeenLastCalledWith(Uint8Array.from([97]))
    expect(
      t.frames.flat().find((f) => f.type === 'command' && f.op.type === 'attachments.commit'),
    ).toMatchObject({
      op: { sha256: 'ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb' },
    })
    expect(await t.client.resources.terminals.create(t.id, laneId, 80, 24)).toEqual({
      ptyId: `remote-pty-${ptyUuid}`,
    })
  } finally {
    vi.unstubAllGlobals()
  }
})
