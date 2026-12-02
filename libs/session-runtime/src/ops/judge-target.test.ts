import { expect, it, vi } from 'vitest'
import { OP_CATALOG } from '@phosphor/shared/ops-catalog'
import { parseOpArgv } from '@phosphor/shared/ops-cli'
import { createOpsDispatcher } from './dispatcher'
import { argsSummary } from './redact'

import {
  agent,
  createHarness,
  machine,
  OTHER,
  OWN,
  surface,
} from './__fixtures__/dispatcher-harness'

const write = (target: string) => ({
  op: 'files.write',
  args: { target, path: 'a.txt', content: 'x', expected: null },
  reason: 'fix',
})

it('asks before an agent writes into another lane’s folder', async () => {
  const h = createHarness()
  const result = await h.dispatcher.run(agent(), write(OTHER))
  expect(result.status).toBe('confirm')
  expect(h.calls.handled).toEqual([])
  expect(h.calls.created[0]?.lane?.ref).toBe(OTHER)
})

it('runs an agent’s write into its own lane at the op’s tier, with its own lane', async () => {
  const h = createHarness()
  expect((await h.dispatcher.run(agent(), write(OWN))).status).toBe('ok')
  expect(h.calls.handled[0]?.ctx.lane?.ref).toBe(OWN)
  expect(h.calls.audit[0]).toMatchObject({ tier: 'lane', scope: 'self', target: OWN })
})

it('lets an agent read another lane’s files without asking, and names that lane', async () => {
  const h = createHarness()
  const read = { op: 'files.read', args: { target: OTHER, path: 'a.txt' } }
  expect((await h.dispatcher.run(agent(), read)).status).toBe('ok')
  expect(h.calls.handled[0]?.ctx.lane?.ref).toBe(OTHER)
  expect(h.calls.audit[0]).toMatchObject({ scope: 'other-lane', target: OTHER })
})

it('gives a surface the lane its target names', async () => {
  const h = createHarness()
  expect((await h.dispatcher.run(surface(), write(OTHER))).status).toBe('ok')
  expect(h.calls.handled[0]?.ctx.lane?.ref).toBe(OTHER)
  const missing = await h.dispatcher.run(surface(), write('local/session:none'))
  expect(missing).toMatchObject({ status: 'denied', code: 'bad-request' })
})

it('leaves ui.open’s target alone: a view is not a lane', async () => {
  const h = createHarness()
  const open = { op: 'ui.open', args: { target: 'settings' }, reason: 'show' }
  expect((await h.dispatcher.run(agent(), open)).status).toBe('ok')
  expect(h.calls.handled[0]?.ctx.lane?.ref).toBe(OWN)
})

it('lists exactly the catalog ops whose target is a lane', () => {
  const withTarget = OP_CATALOG.filter((spec) => {
    const properties = (spec.args as { properties?: Record<string, unknown> }).properties
    return properties !== undefined && 'target' in properties && spec.name !== 'ui.open'
  }).map((spec) => spec.name)
  expect(
    OP_CATALOG.filter((spec) => spec.laneArg === 'target')
      .map((spec) => spec.name)
      .sort(),
  ).toEqual(withTarget.sort())
})

it.each([
  { argv: ['git', 'show', 'HEAD', 'README.md'], ref: 'HEAD', path: 'README.md' },
  {
    argv: ['pr', 'detail', 'https://github.com/example/repo/pull/42'],
    ref: 'https://github.com/example/repo/pull/42',
  },
  { argv: ['git', 'restoreFile', 'HEAD', 'README.md'], ref: 'HEAD', path: 'README.md', ask: true },
])('uses --target for the lane and preserves $ref', async ({ argv, ref, path, ask }) => {
  const h = createHarness()
  const dispatcher = createOpsDispatcher(h.binding, {
    ...h.deps,
    parseArgv: (argv, content) => parseOpArgv(argv, undefined, { content }),
  })
  const result = await dispatcher.runFromTool('s1', {
    v: 1,
    id: 'target',
    argv: [...argv, '--target', OTHER],
    reason: 'test',
    deadlineMs: 30_000,
  })
  if (ask) {
    expect(result.status).toBe('confirm')
    expect(h.calls.created[0]?.lane?.ref).toBe(OTHER)
  } else {
    expect(result.status).toBe('ok')
    expect(h.calls.handled[0]).toMatchObject({
      args: { target: OTHER, ref, ...(path ? { path } : {}) },
      ctx: { lane: { ref: OTHER } },
    })
  }
})

it.each([
  [['files', 'read', 'test.txt'], { target: OWN, path: 'test.txt' }],
  [['git', 'show', 'HEAD', 'test.txt'], { target: OWN, ref: 'HEAD' }],
  [['pr', 'list'], { target: OWN }],
  [['pr', 'status', '--refs', '42'], { target: OWN, refs: ['42'] }],
  [['pr', 'detail', '42'], { target: OWN, ref: '42' }],
  [['lane', 'read'], { ref: OWN }],
  [['lane', 'tree'], { ref: OWN }],
  [['lane', 'export'], { ref: OWN }],
] as const)('defaults %j only for a local agent lane', async (argv, args) => {
  const run = vi.fn(async () => ({
    status: 'ok' as const,
    applies: 'now' as const,
    text: 'routed',
  }))
  const h = createHarness({ remote: { run } })
  const dispatcher = createOpsDispatcher(h.binding, {
    ...h.deps,
    parseArgv: (argv) => parseOpArgv(argv),
  })
  const op = `${argv[0]}.${argv[1]}`
  const { target: _target, ...withoutTarget } = args as Record<string, unknown>
  if (argv[0] === 'lane') delete withoutTarget.ref
  const request = { v: 1 as const, id: 'self', argv, deadlineMs: 30_000 }
  expect(await dispatcher.runFromTool('s1', request)).toMatchObject({ status: 'ok' })
  expect(h.calls.handled[0]).toMatchObject({ args, ctx: { lane: { ref: OWN } } })
  expect(await dispatcher.runFromCli({ kind: 'local', clientId: 'cli' }, request)).toMatchObject({
    code: 'bad-request',
  })
  expect(await dispatcher.run(machine(), { op, args: withoutTarget })).toMatchObject({
    code: 'bad-request',
  })
  expect(await dispatcher.run(surface(), { op, args: withoutTarget })).toMatchObject({
    code: 'bad-request',
  })
  expect(
    await dispatcher.runFromTool('s1', { ...request, argv: [...argv, '--host', 'other'] }),
  ).toMatchObject({ code: 'bad-request' })
  expect(run).not.toHaveBeenCalled()
  expect(h.calls.handled).toHaveLength(1)
})

it('binds a defaulted write to the resolved lane through approval, audit and Undo', async () => {
  const h = createHarness({ policy: { ops: { 'files.rename': 'ask' } } })
  const dispatcher = createOpsDispatcher(h.binding, { ...h.deps, redact: argsSummary })
  const request = { op: 'files.rename', args: { from: 'old.txt', to: 'new.txt' }, reason: 'fix' }
  const confirm = await dispatcher.run(agent(), request)
  expect(confirm.status).toBe('confirm')
  if (confirm.status !== 'confirm') return
  const args = { ...request.args, target: OWN }
  expect(h.calls.created[0]).toMatchObject({ args, lane: { ref: OWN } })
  h.approve(confirm.confirmId)
  expect(await dispatcher.run(agent(), { ...request, confirm })).toMatchObject({ status: 'ok' })
  expect(h.calls.consumed[0]).toMatchObject({ args })
  expect(h.calls.audit[0]).toMatchObject({
    target: OWN,
    scope: 'self',
    argsSummary: expect.stringContaining(OWN),
    undoRecord: {
      forward: args,
      inverse: { op: 'files.rename', args: { target: OWN, from: 'new.txt', to: 'old.txt' } },
    },
  })
})

it('can inspect a busy, controlled lane under read-only policy', async () => {
  const h = createHarness({
    policy: { agentControl: 'read' },
    lanes: [
      {
        ref: OTHER,
        sessionId: 's2',
        title: 'Other',
        cwd: '/tmp',
        busy: true,
        controller: { clientId: 'other', label: 'Other' },
      },
    ],
  })
  const op = 'mcp.lane'
  const args = { ref: OTHER, server: 'fixture', action: 'inspect' }
  for (const principal of [agent(), surface()])
    expect(await h.run(principal, { op, args })).toMatchObject({ status: 'ok' })
  expect(h.calls.audit[0]?.tier).toBe('read')
})
