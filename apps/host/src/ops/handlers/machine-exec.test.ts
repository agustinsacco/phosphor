import { mkdir, mkdtemp, readFile, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { machineExecRunsAsJob } from '@phosphor/shared/ops'
import type { OpHandlerContext } from '@phosphor/session-runtime/ops/types'
import { domainHandlers, type DaemonHandlerDeps } from './index'

const LANE = '6f1c2b0e-3a4d-4c5e-8f9a-0b1c2d3e4f50'
let root: string
let state: string

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'machine-exec-')))
  state = join(root, 'state', 'phosphor-host')
  await mkdir(join(root, 'repo', 'lane'), { recursive: true })
  await mkdir(state, { recursive: true })
})
afterEach(() => rm(root, { recursive: true, force: true }))

function handler(env: Record<string, string> = {}, secrets: string[] = []) {
  const repo = { id: 'r1', name: 'repo', path: join(root, 'repo') }
  const deps = {
    shellEnvironment: null,
    log: () => {},
    store: {
      listRepositories: () => [repo],
      getLane: (id: string) =>
        id === LANE
          ? { cwd: join(root, 'repo', 'lane'), repositoryId: 'r1', removedAt: null }
          : null,
    },
    machineExec: {
      environment: () => ({
        env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: root, ...env },
        secrets,
      }),
      hide: (text: string) => text,
      privateFolders: [state, join(root, 'config', 'phosphor-host')],
    },
  } as unknown as DaemonHandlerDeps
  const run = domainHandlers(deps)['machine.exec']!
  return (args: object, lane?: string) =>
    run(args, {
      principal: { kind: 'machine', machineId: 'm1', clientId: 'c1', label: 'stark' },
      signal: new AbortController().signal,
      log: () => {},
      ...(lane
        ? {
            lane: {
              ref: `host:h1/lane:${lane}`,
              sessionId: null,
              title: 'L',
              cwd: '',
              busy: false,
              controller: null,
            },
          }
        : {}),
    } as unknown as OpHandlerContext)
}

it('answers a non-zero exit as data with both streams, and audits only the outcome', async () => {
  const out = await handler()({ argv: ['sh', '-c', 'echo out; echo err >&2; exit 3'] })
  expect(out.data).toMatchObject({ exitCode: 3, signal: null, timedOut: false, cwd: root })
  expect(out.text).toContain('Exit code 3')
  expect(out.text).toContain('stdout:\nout\n')
  expect(out.text).toContain('stderr:\nerr\n')
  expect(out.auditText).toMatch(/^exit 3 \(\d+ ms\)$/)
})

it('keeps the first 4 KiB and the last 20 KiB of a stream and strips terminal controls', async () => {
  const run = handler()
  const big = await run({ argv: ['sh', '-c', 'yes 0123456789abcdef | head -c 100000; echo END'] })
  expect(big.data).toMatchObject({
    truncated: { stdout: true, stderr: false },
    droppedBytes: { stdout: 100004 - 4096 - 20480, stderr: 0 },
  })
  expect(big.text).toContain('bytes dropped')
  expect(big.text).toContain('END')
  expect(Buffer.byteLength(big.text)).toBeLessThan(26 * 1024)
  const ansi = await run({ argv: ['printf', '\\033[31mred\\033[0m\\007\\tok\\n'] })
  expect(ansi.text).toContain('stdout:\nred\tok\n')
})

it('kills the whole process group at the timeout', async () => {
  const pidFile = join(root, 'pid')
  const out = await handler()({
    argv: ['sh', '-c', `sleep 100 & echo $! > ${pidFile}; wait`],
    timeout: 1,
  })
  expect(out.data).toMatchObject({ timedOut: true, exitCode: null })
  expect(out.auditText).toMatch(/^timed out \(\d+ ms\)$/)
  const pid = Number(await readFile(pidFile, 'utf8'))
  await new Promise((r) => setTimeout(r, 100))
  expect(() => process.kill(pid, 0)).toThrow()
}, 10_000)

it('runs in a registered folder or a lane, and refuses a raw path', async () => {
  const run = handler()
  expect((await run({ argv: ['pwd'], cwd: 'repo' })).text).toContain(`${join(root, 'repo')}\n`)
  expect((await run({ argv: ['pwd'], target: LANE }, LANE)).text).toContain(
    `${join(root, 'repo', 'lane')}\n`,
  )
  await expect(run({ argv: ['pwd'], cwd: '/etc' })).rejects.toMatchObject({
    code: 'bad-request',
    message: expect.stringMatching(/^No registered folder matches \/etc/),
  })
  await expect(run({ argv: ['pwd'], cwd: 'repo', target: LANE }, LANE)).rejects.toMatchObject({
    code: 'bad-request',
  })
})

it('refuses privilege, remote shells, agents and the Host’s private files', async () => {
  const run = handler()
  for (const argv of [
    ['sudo', 'ls'],
    ['/usr/bin/ssh', 'host'],
    ['pi', '-p'],
    ['phosphor', 'x'],
  ])
    await expect(run({ argv })).rejects.toMatchObject({ code: 'forbidden' })
  for (const path of [join(state, 'agent-policy.json'), '~/.config/phosphor-host/local-key.pem'])
    await expect(run({ argv: ['cat', path] })).rejects.toMatchObject({ code: 'forbidden' })
  expect((await run({ argv: ['echo', 'phosphor-host.service'] })).text).toContain(
    'phosphor-host.service',
  )
})

it('runs in the lane environment with no terminal, pager, color or askpass', async () => {
  const run = handler({ SUDO_ASKPASS: '/bin/askpass', TERM: 'xterm', MYSECRET: 'hunter2hunter2' }, [
    'hunter2hunter2',
  ])
  const shown = await run({
    argv: [
      'sh',
      '-c',
      'echo $TERM $NO_COLOR $PAGER $GIT_TERMINAL_PROMPT ${SUDO_ASKPASS:-none} $MYSECRET $EXTRA',
    ],
    env: ['EXTRA=yes'],
  })
  expect(shown.text).toContain('stdout:\ndumb 1 cat 0 none [redacted] yes\n')
  for (const env of [['PATH=/x'], ['API_TOKEN=x'], ['LD_PRELOAD=/x']])
    await expect(run({ argv: ['true'], env })).rejects.toMatchObject({ code: 'bad-request' })
})

it('runs inline up to 25 seconds and as a job above that', () => {
  expect(machineExecRunsAsJob({})).toBe(false)
  expect(machineExecRunsAsJob({ timeout: 25 })).toBe(false)
  expect(machineExecRunsAsJob({ timeout: 26 })).toBe(true)
})
