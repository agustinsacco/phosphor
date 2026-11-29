import {
  constants,
  existsSync,
  fstatSync,
  fsyncSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import type * as NodeFs from 'node:fs'
import { access, lstat } from 'node:fs/promises'
import type * as NodeFsPromises from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { sessionDirForCwd } from '@phosphor/session-runtime/pi/pi-paths'
import { createReservedLane } from '@phosphor/session-runtime/pi/reserved-lane'
import type { RuntimeState } from '../session/runtime-state'
import type { RuntimeService } from '../session/runtime-wiring'
import { reserveLane } from '../session/reserved-lanes'
import { sha256 } from './__fixtures__/staged-brain'
import { createBrainAgentTranscriptImport, type BrainAgentBindingPort } from './agent-import'

vi.mock(import('node:fs'), async (importOriginal) => {
  const fs = await importOriginal()
  return { ...fs, openSync: vi.fn(fs.openSync), fsyncSync: vi.fn(fs.fsyncSync) }
})
vi.mock(import('node:fs/promises'), async (importOriginal) => {
  const fs = await importOriginal()
  return { ...fs, access: vi.fn(fs.access), lstat: vi.fn(fs.lstat) as typeof fs.lstat }
})

const folders: string[] = []
afterEach(() => {
  vi.restoreAllMocks()
  vi.resetAllMocks()
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true })
})
const temp = (name: string) => {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), `${name}-`)))
  folders.push(folder)
  return folder
}
const DESKTOP_CWD = '/made-up/Phosphor/brain/Brain'
const header = (id: string) =>
  JSON.stringify({ type: 'session', version: 3, id, timestamp: '2026-10-01', cwd: DESKTOP_CWD })
const BODY = `${JSON.stringify({ type: 'message', id: 'a1', message: { role: 'user', content: 'Defrag Harbor — “Tom Lee”' } })}\n`
const OLD = `${header('agent-old')}\n${BODY}`
const ACTIVE = `${header('agent-now')}\n${BODY}`

/** A published Brain with two sealed transcripts and the agent worker's binding. */
function world(options: { bound?: string | null; sessionsRoot?: string } = {}) {
  const state = temp('harbor-host')
  const sessionsRoot = options.sessionsRoot ?? temp('harbor-sessions')
  const sealed = temp('harbor-sealed')
  const laneFolder = join(state, 'brain', 'Brain')
  mkdirSync(laneFolder, { recursive: true })
  writeFileSync(join(sealed, 'old.jsonl'), OLD)
  writeFileSync(join(sealed, 'now.jsonl'), ACTIVE)
  let bound: string | null = options.bound ?? null
  const binds: (string | null)[] = []
  const binding: BrainAgentBindingPort = {
    read: () => bound,
    bind: (file) => {
      if (bound === file) return
      binds.push(file)
      bound = file
    },
  }
  const run = createBrainAgentTranscriptImport({ sessionsRoot, binding })
  const input = {
    migrationId: '00000000-0000-4000-8000-0000000000e1',
    laneFolder,
    active: 'now.jsonl',
    transcripts: [
      { name: 'old.jsonl', sessionId: 'agent-old', file: OLD },
      { name: 'now.jsonl', sessionId: 'agent-now', file: ACTIVE },
    ].map(({ name, sessionId, file }) => ({
      name,
      sessionId,
      path: join(sealed, name),
      sha256: sha256(file),
      bytes: Buffer.byteLength(file),
    })),
  }
  const dir = sessionDirForCwd(laneFolder, sessionsRoot)
  return { run: () => run(input), input, dir, laneFolder, sessionsRoot, binds, bound: () => bound }
}

const permissionDenied = Object.assign(new Error('injected directory open denial'), {
  code: 'EACCES',
  syscall: 'open',
})

/** Model a foreign-owned, searchable but unreadable/unwritable directory without chown or sudo. */
async function searchOnly(path: string) {
  const fs = await vi.importActual<typeof NodeFsPromises>('node:fs/promises')
  vi.spyOn(process, 'getuid').mockReturnValue(4242)
  vi.spyOn(process, 'geteuid').mockReturnValue(4242)
  vi.mocked(lstat).mockImplementation(async (name, options) => {
    const info = await fs.lstat(name, options)
    if (name === path) Object.assign(info, { uid: 0, mode: (Number(info.mode) & ~0o777) | 0o711 })
    return info
  })
  vi.mocked(access).mockImplementation((name, mode) =>
    name === path && (mode === constants.R_OK || mode === constants.W_OK)
      ? Promise.reject(permissionDenied)
      : fs.access(name, mode),
  )
}

async function aliasedSessions() {
  const root = temp('harbor-search-only')
  const transit = join(root, 'transit')
  const home = join(transit, 'home')
  const alias = join(root, 'alias')
  mkdirSync(home, { recursive: true })
  symlinkSync(home, alias)
  await searchOnly(transit)
  const fs = await vi.importActual<typeof NodeFs>('node:fs')
  vi.mocked(openSync).mockImplementation((path, flags, mode) => {
    if (path === transit) throw permissionDenied
    return fs.openSync(path, flags, mode)
  })
  return { ...world({ sessionsRoot: join(alias, '.pi', 'agent', 'sessions') }), transit, home }
}

describe('importing the Brain Agent conversation', () => {
  it('binds and retries through a search-only transit ancestor of an aliased sessions root', async () => {
    const w = await aliasedSessions()
    const target = join(w.dir, 'now.jsonl')
    for (let attempt = 0; attempt < 2; attempt++) {
      vi.mocked(openSync).mockClear()
      await expect(w.run()).resolves.toEqual({ bound: target })
      for (const path of [
        w.dir,
        w.sessionsRoot,
        realpathSync(w.dir),
        join(w.home, '.pi'),
        w.transit,
      ])
        expect(openSync).toHaveBeenCalledWith(path, constants.O_RDONLY)
    }
    expect(w.binds).toEqual([target])
  })

  it('blocks binding on fsync failure in an aliased ancestor even after mkdir is visible', async () => {
    const w = await aliasedSessions()
    const parent = join(w.home, '.pi')
    const target = join(w.dir, 'now.jsonl')
    const error = Object.assign(new Error('injected directory fsync failure'), { code: 'EIO' })
    const fs = await vi.importActual<typeof NodeFs>('node:fs')
    vi.mocked(fsyncSync).mockImplementation((fd) => {
      const dir = statSync(parent, { bigint: true })
      const opened = fstatSync(fd, { bigint: true })
      if (opened.ino === dir.ino && opened.dev === dir.dev) throw error
      fs.fsyncSync(fd)
    })
    expect(existsSync(parent)).toBe(false)
    for (let attempt = 0; attempt < 2; attempt++) {
      await expect(w.run()).rejects.toBe(error)
      expect(existsSync(target)).toBe(true)
      expect(w.binds).toEqual([])
    }
    const inode = statSync(target, { bigint: true }).ino
    vi.mocked(fsyncSync).mockReset()
    await expect(w.run()).resolves.toEqual({ bound: target })
    expect(statSync(target, { bigint: true }).ino).toBe(inode)
  })

  it('does not excuse an open denial at the sessions root itself', async () => {
    const w = world()
    await searchOnly(w.sessionsRoot)
    const fs = await vi.importActual<typeof NodeFs>('node:fs')
    vi.mocked(openSync).mockImplementation((path, flags, mode) => {
      if (path === w.sessionsRoot) throw permissionDenied
      return fs.openSync(path, flags, mode)
    })
    await expect(w.run()).rejects.toBe(permissionDenied)
    expect(w.binds).toEqual([])
  })

  it('keeps history byte for byte and binds the active one, resuming in the Host lane folder', async () => {
    const w = world()
    expect(await w.run()).toEqual({ bound: join(w.dir, 'now.jsonl') })
    expect(readFileSync(join(w.dir, 'old.jsonl'), 'utf8')).toBe(OLD)
    const active = readFileSync(join(w.dir, 'now.jsonl'), 'utf8')
    const [first, ...rest] = active.split('\n')
    expect(JSON.parse(first!)).toEqual({ ...JSON.parse(header('agent-now')), cwd: w.laneFolder })
    expect(rest.join('\n')).toBe(BODY)
    expect(w.bound()).toBe(join(w.dir, 'now.jsonl'))
  })

  it('is idempotent: a second run binds and copies nothing new', async () => {
    const w = world()
    await w.run()
    expect(await w.run()).toEqual({ bound: join(w.dir, 'now.jsonl') })
    expect(w.binds).toEqual([join(w.dir, 'now.jsonl')])
  })

  it('finishes a publish interrupted between linking the transcript and removing its temporary name', async () => {
    const w = world()
    mkdirSync(w.dir, { recursive: true })
    const partial = join(w.dir, `.import-${w.input.migrationId}-${sha256('old.jsonl')}`)
    writeFileSync(partial, OLD, { mode: 0o600 })
    linkSync(partial, join(w.dir, 'old.jsonl'))
    await expect(w.run()).resolves.toEqual({ bound: join(w.dir, 'now.jsonl') })
    expect(existsSync(partial)).toBe(false)
    expect(readFileSync(join(w.dir, 'old.jsonl'), 'utf8')).toBe(OLD)
  })

  it('refuses two names for an inode unless the second is the exact temporary for this move', async () => {
    const w = world()
    mkdirSync(w.dir, { recursive: true })
    const elsewhere = join(temp('ledger-history'), 'old.jsonl')
    writeFileSync(elsewhere, OLD)
    linkSync(elsewhere, join(w.dir, 'old.jsonl'))
    await expect(w.run()).rejects.toThrow('already holds a different')
    expect(w.binds).toEqual([])
  })

  it('never overwrites a different transcript already in the lane’s folder', async () => {
    const w = world()
    mkdirSync(w.dir, { recursive: true })
    writeFileSync(join(w.dir, 'old.jsonl'), `${header('agent-old')}\n{"Kestrel":1}\n`)
    await expect(w.run()).rejects.toThrow('already holds a different')
    expect(w.binds).toEqual([])
  })

  it('never follows a link planted where a transcript goes', async () => {
    const w = world()
    mkdirSync(w.dir, { recursive: true })
    const elsewhere = join(temp('ledger-elsewhere'), 'old.jsonl')
    writeFileSync(elsewhere, OLD)
    symlinkSync(elsewhere, join(w.dir, 'old.jsonl'))
    await expect(w.run()).rejects.toThrow('already holds a different')
  })

  it('refuses a sealed copy whose header id is not the verified one', async () => {
    const w = world()
    const input = {
      ...w.input,
      transcripts: w.input.transcripts.map((t) => ({ ...t, sessionId: 'x' })),
    }
    const run = createBrainAgentTranscriptImport({
      sessionsRoot: w.sessionsRoot,
      binding: { read: () => null, bind: () => undefined },
    })
    await expect(run(input)).rejects.toThrow('not the verified conversation')
  })

  it('refuses when the lane is already bound to another conversation', async () => {
    const w = world({ bound: '/made-up/other.jsonl' })
    await expect(w.run()).rejects.toThrow('already has a conversation')
    expect(w.binds).toEqual([])
  })

  it('the reserved lane resumes the bound transcript by path', async () => {
    const w = world()
    await w.run()
    const lane = createReservedLane('brain-agent', w.laneFolder)
    const sessions = new Map<string, { reserved: unknown; client: unknown }>()
    const opened: unknown[] = []
    const state = {
      reserved: [],
      life: { assertReady: () => undefined },
      machine: {
        env: { PI_CODING_AGENT_SESSION_DIR: w.sessionsRoot },
        log: { hide: (t: string) => t },
      },
      registry: { get: (id: string) => sessions.get(id) },
    } as unknown as RuntimeState
    const service = {
      create: async (options: unknown) => {
        opened.push(options)
        sessions.set('brain-1', { reserved: lane, client: {} })
        return { sessionId: 'brain-1' }
      },
    } as unknown as RuntimeService
    const runtime = reserveLane(state, service, lane)
    await runtime.open({ sessionPath: w.bound()! }, () => undefined)
    expect(opened).toEqual([{ workspacePath: w.laneFolder, sessionPath: join(w.dir, 'now.jsonl') }])
  })
})
