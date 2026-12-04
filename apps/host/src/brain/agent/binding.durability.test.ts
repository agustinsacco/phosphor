import * as fs from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { sessionDirForCwd } from '@phosphor/session-runtime/pi/pi-paths'
import {
  ACTIVE,
  BEGIN,
  TRANSCRIPT,
  handoverWorld,
  stageBrain,
} from '../../brain-handover/__fixtures__/staged-brain'
import { createBrainAgentTranscriptImport } from '../../brain-handover/agent-import'
import { handoverPaths, readClaim, readHandover } from '../../brain-handover/layout'
import { publishSealed } from '../../brain-handover/publish'
import { recoverBrainHandover } from '../../brain-handover/recover'
import { createBrainAgentBinding } from './binding'
import { createProductionBrainAgent } from './production'

vi.mock(import('node:fs'), async (importOriginal) => {
  const actual = await importOriginal()
  return { ...actual, fsyncSync: vi.fn(actual.fsyncSync) }
})

const cleanup: (() => void)[] = []
afterEach(() => {
  vi.resetAllMocks()
  for (const dispose of cleanup.splice(0)) dispose()
})

/** Follow the real descriptors and fail only the selected binding sync, not the seal or journal. */
async function watchSync(path: string, visit: (kind: string) => void) {
  const real = await vi.importActual<typeof fs>('node:fs')
  const paths = {
    staged: `${path}.${process.pid}.tmp`,
    installed: path,
    directory: dirname(path),
    parent: dirname(dirname(path)),
  }
  vi.mocked(fs.fsyncSync).mockImplementation((fd) => {
    const { dev, ino } = real.fstatSync(fd, { bigint: true })
    for (const [kind, path] of Object.entries(paths)) {
      const info = real.statSync(path, { bigint: true, throwIfNoEntry: false })
      if (info?.dev === dev && info.ino === ino) visit(kind)
    }
    real.fsyncSync(fd)
  })
  return paths
}

function freshBindingPath() {
  const root = fs.mkdtempSync(join(tmpdir(), 'brain-binding-durability-'))
  cleanup.push(() => fs.rmSync(root, { recursive: true, force: true }))
  return join(root, 'brain', 'agent-lane.json')
}

const failure = Object.assign(new Error('injected binding fsync failure'), { code: 'EIO' })
const disk = (path: string) =>
  JSON.parse(fs.readFileSync(path, 'utf8')) as {
    ref: string
    sessionFile: string | null
    fence: number
  }

it('syncs the first private binding before rename and makes its new directory entry durable', async () => {
  const path = freshBindingPath()
  const binding = createBrainAgentBinding(path)
  const seen: string[] = []
  let fail = true
  await watchSync(path, (kind) => {
    seen.push(kind)
    if (kind === 'staged') expect(fs.existsSync(path)).toBe(false)
    if (kind === 'parent' && fail) throw failure
  })
  await expect(binding.read()).rejects.toBe(failure)
  expect(seen).toEqual(['staged', 'directory', 'parent'])
  const visible = disk(path)
  // mkdir now sees the folder, but that is not evidence that its parent's entry was synced.
  await expect(binding.read()).rejects.toBe(failure)
  fail = false
  await expect(binding.read()).resolves.toEqual({ ref: visible.ref, sessionFile: null, fence: 1 })
  expect(seen).toEqual([
    'staged',
    'directory',
    'parent',
    'directory',
    'parent',
    'directory',
    'parent',
  ])
  expect(fs.statSync(dirname(path)).mode & 0o777).toBe(0o700)
  expect(fs.statSync(path).mode & 0o777).toBe(0o600)
})

it('does not publish a Take fence on sync failure and retries above the visible fence without yielding', async () => {
  const path = freshBindingPath()
  const binding = createBrainAgentBinding(path)
  const initial = await binding.read()
  const seen: string[] = []
  let fail = true
  await watchSync(path, (kind) => {
    seen.push(kind)
    if (kind === 'directory' && fail) throw failure
  })
  const publish = vi.fn((fence: number) => {
    seen.push('publish')
    expect(disk(path).fence).toBe(fence)
  })
  const admit = () => {
    seen.push('admit')
    queueMicrotask(() => seen.push('yield'))
    return true
  }
  await expect(binding.advance(admit, publish)).rejects.toBe(failure)
  expect(publish).not.toHaveBeenCalled()
  expect(disk(path).fence).toBe(initial.fence + 1)
  expect(seen).toEqual(['staged', 'admit', 'directory', 'yield'])
  seen.length = 0
  fail = false
  await expect(binding.advance(admit, publish)).resolves.toBe(true)
  expect(publish).toHaveBeenCalledExactlyOnceWith(initial.fence + 2)
  expect(seen).toEqual(['staged', 'admit', 'directory', 'parent', 'publish', 'yield'])
})

async function publishedMove() {
  const world = handoverWorld()
  cleanup.push(world.dispose)
  const { stateDir } = world
  const id = world.migrationId()
  const paths = handoverPaths(stateDir, id)
  const host = world.restart()
  const { staging } = await host['owner.brainHandover.begin']({ migrationId: id, ...BEGIN })
  const files = stageBrain(staging)
  await host['owner.brainHandover.verify']({ migrationId: id, files, activeTranscript: ACTIVE })
  await publishSealed(stateDir, readHandover(stateDir, id)!)
  fs.mkdirSync(paths.scratch, { recursive: true })

  const sessionsRoot = join(stateDir, 'sessions')
  const laneFolder = join(fs.realpathSync(paths.target), 'Brain')
  const target = join(sessionDirForCwd(laneFolder, sessionsRoot), basename(ACTIVE))
  const path = join(paths.target, 'agent-lane.json')
  let bindingInProgress = false
  const reopen = () => {
    const agent = createProductionBrainAgent(
      stateDir,
      sessionsRoot,
      vi.fn(),
      async () => undefined,
      null,
    )
    return {
      agent,
      importAgentTranscripts: createBrainAgentTranscriptImport({
        sessionsRoot,
        binding: {
          read: agent.importBinding.read,
          bind: async (file) => {
            bindingInProgress = true
            try {
              await agent.importBinding.bind(file)
            } finally {
              bindingInProgress = false
            }
          },
        },
      }),
    }
  }
  const live = reopen()
  const original = await live.agent.binding.read()
  return {
    world,
    stateDir,
    id,
    paths,
    laneFolder,
    target,
    path,
    reopen,
    live,
    original,
    isBinding: () => bindingInProgress,
  }
}

// Each case writes, syncs and reopens for real. A small fsync can wait seconds
// behind another job's writeback on the shared CI drive.
it.each(['staged', 'directory'])(
  'retains the seal on %s fsync failure and recovers the exact transcript on reopen',
  async (fault) => {
    const {
      world,
      stateDir,
      id,
      paths,
      laneFolder,
      target,
      path,
      reopen,
      live,
      original,
      isBinding,
    } = await publishedMove()
    const seen: string[] = []
    let fail = true
    const activeOnDisk = () =>
      expect(disk(path)).toEqual({ version: 1, ...original, sessionFile: target })
    const held = () => {
      expect(readHandover(stateDir, id)?.state).toBe('published')
      expect(readClaim(stateDir)).toEqual({ migrationId: id })
      expect(fs.readFileSync(join(paths.sealed, ACTIVE), 'utf8')).toBe(TRANSCRIPT)
      for (const dir of [paths.stage, paths.scratch]) expect(fs.existsSync(dir)).toBe(true)
    }
    const sync = await watchSync(path, (kind) => {
      // The importer also syncs lane ancestors, before the binding is installed.
      if (!isBinding()) return
      seen.push(kind)
      held()
      if (kind === 'staged') {
        expect(disk(`${path}.${process.pid}.tmp`)).toEqual({
          version: 1,
          ...original,
          sessionFile: target,
        })
        expect(disk(path).sessionFile).toBeNull()
      } else activeOnDisk()
      if (kind === fault && fail) throw failure
    })

    await expect(
      world.restart(live)['owner.brainHandover.commit']({ migrationId: id }),
    ).rejects.toThrow(failure.message)
    expect(seen).toEqual(fault === 'staged' ? ['staged'] : ['staged', 'directory'])
    held()
    expect(fs.existsSync(sync.staged)).toBe(false)
    expect(disk(path).sessionFile).toBe(fault === 'staged' ? null : target)

    const log = vi.fn()
    const recover = () => recoverBrainHandover({ stateDir, ...reopen(), log })
    // An equal pointer after rename is still uncertain. Reopening must not skip either sync.
    if (fault === 'directory') {
      seen.length = 0
      await recover()
      expect(seen).toEqual(['installed', 'directory'])
      expect(log).toHaveBeenCalledWith('brain.handover.recovery-failed')
      held()
    }
    seen.length = 0
    fail = false
    await recover()
    expect(seen).toEqual([fault === 'staged' ? 'staged' : 'installed', 'directory', 'parent'])
    expect(readHandover(stateDir, id)?.state).toBe('committed')
    expect(readClaim(stateDir)).toBeNull()
    for (const dir of [paths.stage, paths.sealed, paths.scratch])
      expect(fs.existsSync(dir)).toBe(false)
    const reopened = await reopen().agent.binding.read()
    expect(reopened).toEqual({ ...original, sessionFile: target })
    const [header, ...body] = TRANSCRIPT.split('\n')
    expect(fs.readFileSync(reopened.sessionFile!, 'utf8')).toBe(
      [JSON.stringify({ ...JSON.parse(header!), cwd: laneFolder }), ...body].join('\n'),
    )
  },
  30_000,
)
