import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  createCommandsFixture,
  type CommandsFixture,
} from '../../lanes/__fixtures__/commands.fixture'
import { createOpsService, type OpsService } from '../service'
import type { LaneService } from '../../lanes/service'
import type { OpsRunResult } from '@phosphor/shared/host-protocol-ops'
import { JOB_HOST_HINT } from '@phosphor/session-runtime/ops/job-explain'
import { MODEL_HINT } from './lane-folder'

let f: CommandsFixture
let service: OpsService
const cli = { kind: 'local', clientId: 'cli' } as const
const hostId = '22222222-2222-4222-8222-222222222222'

beforeEach(async () => {
  f = await createCommandsFixture()
  vi.mocked(f.ports.sessions.attach).mockImplementation(async (id, session) => {
    f.sessions.set(id, session)
  })
  f.command.mockResolvedValue(f.success)
  service = await createOpsService({
    stateDirectory: join(f.root, 'state'),
    uid: process.getuid?.(),
    enrolledId: () => hostId,
    selfIds: () => [hostId],
    store: f.store,
    editing: {} as never,
    lanes: { commands: f.service, calls: {} } as unknown as LaneService,
    shellEnvironment: null,
    log: f.ports.log,
    command: f.command,
    unattended: () => false,
    daemonLanes: {
      list: () => f.store.listLanes(),
      summary: (id) => f.store.getLane(id),
      sessionFor: f.ports.sessionFor,
    },
  })
})
afterEach(() => {
  service.close()
  f.cleanup()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

function ok(r: OpsRunResult) {
  if (r.status !== 'ok') throw Error(JSON.stringify(r))
  return r
}
async function create(args: Record<string, unknown>) {
  const started = ok(await service.dispatcher.run(cli, { op: 'lane.create', args }))
  const { jobId } = started.data as { jobId: string }
  const status = async () =>
    ok(await service.dispatcher.run(cli, { op: 'job.status', args: { jobId } }))
  await vi.waitFor(async () =>
    expect((await status()).data).not.toMatchObject({ state: 'running' }),
  )
  return { started, status: await status() }
}
const repo = () => f.store.listRepositories().find((r) => r.id === f.lane.repositoryId)!

it('creates in a folder named by its folder-list name', async () => {
  const { started, status } = await create({ folder: repo().name })
  expect(started.text).toBe(
    `Started lane creation. Check it with: phosphor job status ${(started.data as { jobId: string }).jobId}`,
  )
  const job = status.data as { result: { data: { laneId: string } } }
  const laneId = job.result.data.laneId
  const ref = `host:${hostId}/lane:${laneId}`
  expect(status.data).toMatchObject({ state: 'done', result: { data: { laneId, ref } } })
  expect(f.store.getLane(laneId)).not.toBeNull()
  expect(status.text).toContain(`Created ${ref}.`)
})

it('names the registered folders, not --fresh, when the folder is unknown', async () => {
  const { status } = await create({ folder: 'no-such-folder' })
  expect(status.data).toMatchObject({ state: 'failed' })
  expect(status.text).toContain('No registered folder matches no-such-folder.')
  expect(status.text).toContain(`${repo().name} (${repo().path})`)
  expect(status.text).not.toContain('--fresh')
})

function seedGit(...branches: string[]) {
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1')
  vi.stubEnv('GIT_CONFIG_GLOBAL', '/dev/null')
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo().path })
  git('init', '-q', '-b', 'main')
  git(
    '-c',
    'user.name=Fixture',
    '-c',
    'user.email=fixture@example.com',
    'commit',
    '-qm',
    'seed',
    '--allow-empty',
  )
  for (const branch of branches) git('branch', branch)
}

it('names a fresh worktree from the first prompt and retries a taken branch like the composer', async () => {
  seedGit('phosphor/fix-the-cafe-composer')
  const prompt = 'Fix the café composer'
  const { status } = await create({ folder: repo().id, fresh: true, prompt })
  expect(status.data).toMatchObject({ state: 'done' })
  expect(f.store.listLanes()).toContainEqual(
    expect.objectContaining({
      worktree: true,
      branch: 'phosphor/fix-the-cafe-composer-2',
      cwd: join(repo().path, '.phosphor', 'worktrees', 'phosphor-fix-the-cafe-composer-2'),
    }),
  )
  expect(f.command).toHaveBeenCalledWith(
    'new-session',
    expect.objectContaining({ type: 'prompt', message: prompt }),
  )
})

it('does not retry with a new name when the caller chose an exact fresh branch', async () => {
  seedGit('explicit-branch')
  const { status } = await create({
    folder: repo().id,
    fresh: true,
    worktree: 'explicit-branch',
    prompt: 'Fix the café composer',
  })
  expect(status.data).toMatchObject({ state: 'failed' })
  expect(status.text).toContain('lane.create: unavailable.')
  expect(f.sent.map(({ receipt }) => receipt)).toContainEqual(
    expect.objectContaining({ status: 'rejected', code: 'branch-exists' }),
  )
  expect(f.ports.sessions.start).not.toHaveBeenCalled()
})

it.each([{}, { name: 'A named lane', prompt: 'A task' }])(
  'refuses --fresh without a branch or an unnamed prompt (%j)',
  async (args) => {
    const { status } = await create({ folder: repo().id, fresh: true, ...args })
    expect(status.text).toContain('--fresh needs --worktree <branch>')
  },
)

it('says to add a provider when a bare model ID fails to start', async () => {
  vi.mocked(f.ports.sessions.start).mockRejectedValueOnce(new Error('unknown model'))
  const { status } = await create({ folder: repo().id, model: 'claude-opus-5-5' })
  expect(status.data).toMatchObject({ state: 'failed' })
  expect(status.text).toContain(MODEL_HINT)
})

it('keeps a provider-qualified start failure free of the model hint', async () => {
  vi.mocked(f.ports.sessions.start).mockRejectedValueOnce(new Error('unknown model'))
  const { status } = await create({ folder: repo().id, model: 'pi-claude-cli/claude-opus-5-5' })
  expect(status.data).toMatchObject({ state: 'failed' })
  expect(status.text).not.toContain(MODEL_HINT)
})

it('lists lanes by folder name', async () => {
  const listed = ok(
    await service.dispatcher.run(cli, { op: 'lane.list', args: { folder: repo().name } }),
  )
  expect((listed.data as { lanes: { laneId: string }[] }).lanes.map((l) => l.laneId)).toContain(
    f.lane.laneId,
  )
})

it('tells the caller where a job lives when it is not here', async () => {
  const r = await service.dispatcher.run(cli, { op: 'job.status', args: { jobId: 'missing' } })
  expect(r).toMatchObject({ status: 'denied', text: expect.stringContaining(JOB_HOST_HINT) })
})
