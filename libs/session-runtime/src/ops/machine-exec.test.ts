import { expect, it } from 'vitest'
import type { OpsRunRequest, OpsRunResult } from '@phosphor/shared/host-protocol-ops'
import type { OpHandlerResult } from './types'
import { OpRefusal } from './builtins'
import { routedAuditText } from './route-result'
import {
  agent,
  createHarness,
  DIGEST,
  local,
  machine,
  surface,
} from './__fixtures__/dispatcher-harness'

const exec = (args: object = {}): OpsRunRequest => ({
  op: 'machine.exec',
  args: { argv: ['kubectl', 'get', 'pods'], ...args },
  reason: 'check the pods',
})
const ran = { text: 'secret output', auditText: 'exit 0 (5 ms)', data: { exitCode: 0 } }
const handlers = (out: () => Promise<OpHandlerResult> = async () => ran) => ({
  'machine.exec': out,
})
const LOCAL = 'Run it in your own shell; machine exec is for another machine (--host).'
const SURFACE = 'Open a terminal on that machine in Phosphor to run commands yourself.'

it('refuses a local agent, the local CLI and a surface before running anything', async () => {
  const h = createHarness({ handlers: handlers() })
  expect(await h.tool({ op: 'machine.exec', args: exec().args })).toMatchObject({
    status: 'denied',
    code: 'bad-request',
    text: LOCAL,
  })
  expect(await h.run(local(), exec())).toEqual({
    status: 'denied',
    code: 'bad-request',
    text: LOCAL,
  })
  expect(await h.run(surface(), exec())).toEqual({
    status: 'denied',
    code: 'forbidden',
    text: SURFACE,
  })
  expect(h.calls.audit).toEqual([])
})

it('runs for another machine by default and audits the command, never its output', async () => {
  const h = createHarness({ handlers: handlers() })
  expect(await h.run(machine(), exec())).toMatchObject({ status: 'ok', text: 'secret output' })
  expect(h.calls.audit).toMatchObject([
    { op: 'machine.exec', tier: 'create', decision: 'allowed', result: 'exit 0 (5 ms)' },
  ])
  h.setPolicy({ machineOps: 'read' })
  expect(await h.run(machine(), exec())).toMatchObject({ status: 'denied', code: 'policy' })
  h.setPolicy({ ops: { 'machine.exec': 'ask' } })
  expect(await h.run(machine(), exec())).toMatchObject({ status: 'confirm' })
})

it('answers busy while the same machine already has an exec running as a job', async () => {
  const h = createHarness({
    handlers: handlers(),
    jobs: true,
    background: (request) => request.op === 'machine.exec',
  })
  expect(await h.run(machine(), exec())).toMatchObject({ status: 'ok', data: { jobId: 'job-1' } })
  expect(await h.run(machine(), exec())).toEqual({
    status: 'denied',
    code: 'busy',
    text: 'A machine exec from this caller is still running; wait for it or cancel its job.',
  })
  await h.calls.jobs[0]!.run(new AbortController().signal)
  expect(await h.run(machine(), exec())).toMatchObject({ status: 'ok', data: { jobId: 'job-2' } })
})

it('refuses an unattended routed exec that the target asks for', async () => {
  const sent: OpsRunRequest[] = []
  const asked: OpsRunResult = {
    status: 'confirm',
    confirmId: '11110000-1111-4111-8111-111111111111',
    digest: DIGEST,
    title: 'Phosphor: Run a command',
    message: 'On this machine:\n• machine.exec',
    items: [{ hostId: null, op: 'machine.exec', ids: [], labels: [] }],
    expiresAt: 2_000_000,
  }
  const h = createHarness({
    remote: {
      run: async (_host, request) => {
        sent.push(request)
        return asked
      },
    },
    agents: { s1: agent({ unattended: true }) },
  })
  const routed = await h.tool({ op: 'machine.exec', args: exec().args, hosts: ['ultron'] })
  expect(routed).toMatchObject({ status: 'denied', code: 'unattended' })
  expect(sent).toHaveLength(1)
})

it('keeps a routed exec’s output out of this machine’s audit', async () => {
  const h = createHarness({
    remote: {
      run: async () => ({
        status: 'ok',
        text: 'secret output',
        applies: 'now',
        data: { exitCode: 2, signal: null, timedOut: false, durationMs: 7 },
      }),
    },
  })
  const routed = await h.tool({ op: 'machine.exec', args: exec().args, hosts: ['ultron'] })
  expect(routed).toMatchObject({ status: 'ok', untrusted: true })
  expect(h.calls.audit).toMatchObject([{ op: 'machine.exec', result: 'exit 2 (7 ms)' }])
})

it('answers busy at admission while the same machine’s inline exec runs, without queueing', async () => {
  let finish: (out: OpHandlerResult) => void = () => {}
  let calls = 0
  const held = () =>
    calls++ === 0
      ? new Promise<OpHandlerResult>((resolve) => (finish = resolve))
      : Promise.resolve(ran)
  const h = createHarness({ handlers: handlers(held) })
  const first = h.run(machine(), exec())
  await new Promise((r) => setTimeout(r, 0))
  const second = h.run(machine(), exec())
  const waited = await Promise.race([second, new Promise((r) => setTimeout(() => r('queued'), 50))])
  expect(waited).toEqual({
    status: 'denied',
    code: 'busy',
    text: 'A machine exec from this caller is still running; wait for it or cancel its job.',
  })
  finish(ran)
  await expect(first).resolves.toMatchObject({ status: 'ok' })
  expect(await h.run(machine(), exec())).toMatchObject({ status: 'ok' })
})

it('ends a failed exec job’s audit row with its final state', async () => {
  const h = createHarness({
    handlers: handlers(),
    jobs: true,
    background: (request) => request.op === 'machine.exec',
  })
  expect(await h.run(machine(), exec())).toMatchObject({ status: 'ok' })
  h.calls.jobs[0]!.failed?.('Cancelled.')
  expect(h.calls.completed).toEqual([
    { id: 'audit-1', op: 'machine.exec', text: 'failed: Cancelled.' },
  ])
})

it('audits a guardrail refusal on the target', async () => {
  const refused = async (): Promise<OpHandlerResult> => {
    throw new OpRefusal('forbidden', 'machine exec does not run sudo.')
  }
  const h = createHarness({ handlers: handlers(refused) })
  expect(await h.run(machine(), exec())).toMatchObject({ status: 'denied', code: 'forbidden' })
  expect(h.calls.audit).toMatchObject([
    { op: 'machine.exec', decision: 'denied-policy', result: 'machine exec does not run sudo.' },
  ])
})

it('keeps an exec job’s output out of the origin’s audit of job.status', () => {
  const job = {
    jobId: 'j1',
    op: 'machine.exec',
    state: 'done',
    result: { text: 'secret output', data: { exitCode: 1, timedOut: false, durationMs: 9 } },
  }
  const ok = (data: unknown): OpsRunResult => ({
    status: 'ok',
    text: 'Job j1: done.\nsecret output',
    applies: 'now',
    data,
  })
  expect(routedAuditText('job.status', ok(job))).toBe('Job j1: done. exit 1 (9 ms)')
  const other = { ...job, op: 'package.update' }
  expect(routedAuditText('job.status', ok(other))).toBe('Job j1: done.\nsecret output')
})
