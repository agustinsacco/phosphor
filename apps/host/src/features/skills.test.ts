vi.mock('@phosphor/session-runtime/pi/packages', () => ({ listPackages: async () => [] }))
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtemp, mkdir, realpath, writeFile, rm, symlink } from 'node:fs/promises'
import * as fsPromises from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import type { HostInspection } from '../commands/doctor'
import type { StoredLane } from '../lanes/store'
import type { FeatureContext, HostFeature } from './feature'
import { createSkillsFeature, skillsWithFiles } from './skills'
import { INSPECTION_DEADLINE_MS } from './machine'

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof fsPromises>()
  return {
    ...actual,
    stat: vi.fn(actual.stat),
    open: vi.fn(actual.open),
    realpath: vi.fn(actual.realpath),
  }
})

let root: string
let repo: string
let bundle: string
let commands: unknown[]
let models: unknown[]
let feature: HostFeature
let removed = false
let active = true
let cwd: string
let payload: string | undefined
let generation = 0
let piEnv: Record<string, string>
const laneId = randomUUID()
const model = { id: 'model', name: 'Model', provider: 'provider', reasoning: true }
const command = (path: string, scope = 'user') => ({
  name: 'skill:demo',
  description: 'Example',
  source: 'skill',
  sourceInfo: { path, scope },
})
const lane = (): StoredLane => ({
  laneId,
  repositoryId: 'a'.repeat(16),
  cwd,
  sessionFile: null,
  removedAt: removed ? new Date().toISOString() : null,
  title: null,
  branch: null,
  worktree: false,
  activity: 'idle',
  model: null,
  createdAt: new Date().toISOString(),
  control: { fence: 1, controller: null },
  updatedAt: new Date().toISOString(),
  attention: 0,
  read: 0,
})
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'host-skills-')))
  repo = join(root, 'repo')
  await mkdir(repo)
  execFileSync('git', ['init', '-q', repo])
  cwd = repo
  bundle = join(root, 'global', 'demo')
  await mkdir(bundle, { recursive: true })
  await writeFile(join(bundle, 'SKILL.md'), 'global')
  models = [model]
  commands = [command(join(bundle, 'SKILL.md'))]
  removed = false
  active = true
  payload = undefined
  piEnv = {}
  const script = join(root, 'pi.cjs')
  await writeFile(
    script,
    `let text='';process.stdin.on('data', c=>text+=c);process.stdin.on('data',()=>{if(!text.includes('\\n'))return;const q=JSON.parse(text);const data=q.type==='get_commands'?{commands:JSON.parse(process.env.COMMANDS).map(c=>c.name==='$cwd'?{...c,description:process.cwd()}:c)}:{models:JSON.parse(process.env.MODELS)}; console.log((process.env.PAYLOAD?require('node:fs').readFileSync(process.env.PAYLOAD,'utf8'):undefined)||JSON.stringify({type:'response',id:q.id,success:true,data}));});`,
  )
  const context: FeatureContext = {
    home: root,
    env: {},
    log: () => {},
    store: {
      getLane: (id) => (id === laneId ? lane() : null),
      listRepositories: () => (active ? [{ id: 'a'.repeat(16), name: 'repo', path: repo }] : []),
    },
  }
  feature = createSkillsFeature(context, {
    generation: () => generation,
    inspect: async (): Promise<HostInspection> => {
      if (payload) await writeFile(join(root, 'payload'), payload)
      return {
        report: {
          ok: true,
          exitCode: 0,
          host: { version: '1', node: '24', platform: 'linux' },
          config: { path: '' },
          checks: [],
          lanes: { native: { available: true }, claude: { available: false } },
          providers: [
            { id: 'provider', name: 'Provider', status: 'ready', reason: 'private diagnostic' },
          ],
        },
        machine: null,
        secrets: [],
        piVersion: '1',
        claude: null,
        pi: {
          launch: { binaryPath: process.execPath, prefixArgs: [script], version: '1' },
          environment: {
            env: {
              ...piEnv,
              COMMANDS: JSON.stringify(commands),
              MODELS: JSON.stringify(models),
              ...(payload ? { PAYLOAD: join(root, 'payload') } : {}),
            },
            secrets: [],
            names: [],
            ambient: [],
            unset: [],
          },
        },
      }
    },
  })
})
afterEach(async () => {
  vi.restoreAllMocks()
  await rm(root, { recursive: true, force: true })
})
const read = (params: unknown = { name: 'demo' }) => feature.call('skills.read', params)
const messages: Record<string, string> = {
  'bad-request': 'Invalid feature request.',
  'unknown-lane': 'No such lane on this machine.',
  'too-large': 'Feature result exceeds its limit; narrow the request.',
  unsupported: 'This feature is unavailable on this binding: it is not configured here.',
}
const error = (code: string, message = messages[code]) => ({ ok: false, error: { code, message } })
describe('createSkillsFeature', () => {
  it('rejects methods outside the allowlist', async () => {
    expect(await feature.call('machine.execute', {})).toEqual(error('unsupported'))
  })
  it('reads the Host catalogue, projects metadata and rejects caller executable/environment', async () => {
    models = [{ ...model, credential: 'private', contextWindow: 200000 }]
    expect(await feature.call('machine.models', {})).toEqual({
      ok: true,
      data: { models: [{ ...model, contextWindow: 200000 }], source: 'pi' },
    })
    for (const params of [{ binaryPath: '/bin/sh' }, { env: {} }, { laneId }])
      expect(await feature.call('machine.models', params)).toEqual(error('bad-request'))
  })
  it('answers the Host pi’s default model and thinking level, and no other setting', async () => {
    const agentDir = join(root, '.pi', 'agent')
    await mkdir(agentDir, { recursive: true })
    await writeFile(
      join(agentDir, 'settings.json'),
      JSON.stringify({
        defaultProvider: 'provider',
        defaultModel: 'model',
        defaultThinkingLevel: 'high',
        theme: 'private-theme',
        packages: ['npm:private-package'],
        compaction: { enabled: false },
        apiKey: 'sk-private',
      }),
    )
    const reply = await feature.call('machine.models', {})
    expect(reply).toEqual({
      ok: true,
      data: {
        models: [model],
        source: 'pi',
        defaults: { model: { provider: 'provider', id: 'model' }, thinkingLevel: 'high' },
      },
    })
    expect(JSON.stringify(reply)).not.toMatch(/private|compaction/)
  })
  it('reads the defaults from the agent folder pi’s environment names', async () => {
    const agentDir = join(root, 'custom-agent')
    piEnv = { PI_CODING_AGENT_DIR: agentDir }
    await mkdir(agentDir)
    await writeFile(join(agentDir, 'settings.json'), '{"defaultThinkingLevel":"low"}')
    expect(await feature.call('machine.models', {})).toMatchObject({
      data: { defaults: { thinkingLevel: 'low' } },
    })
  })
  it('omits the defaults when pi sets none or its settings are unreadable', async () => {
    const agentDir = join(root, '.pi', 'agent')
    await mkdir(agentDir, { recursive: true })
    const settings = join(agentDir, 'settings.json')
    const plain = { ok: true, data: { models: [model], source: 'pi' } }
    await writeFile(settings, JSON.stringify({ theme: 'dark', defaultModel: 'model' }))
    expect(await feature.call('machine.models', {})).toEqual(plain)
    await writeFile(settings, '{"defaultProvider":"provider",')
    expect(await feature.call('machine.models', {})).toEqual(plain)
    await rm(settings)
    const elsewhere = join(root, 'elsewhere.json')
    await writeFile(elsewhere, '{"defaultProvider":"provider","defaultModel":"model"}')
    await symlink(elsewhere, settings)
    expect(await feature.call('machine.models', {})).toEqual(plain)
  })
  it('lists commands in a configured repository, else the home, and never a caller path', async () => {
    const projected = {
      name: 'skill:demo',
      description: 'Example',
      source: 'skill',
      sourceInfo: {
        path: join(repo, '.pi', 'skills', 'local', 'SKILL.md'),
        source: 'local',
        scope: 'project',
        origin: 'top-level',
      },
    }
    commands = [
      { name: '$cwd', source: 'extension', secret: 'private' },
      { ...projected, sourceInfo: { ...projected.sourceInfo, baseDir: undefined, extra: 1 } },
    ]
    expect(await feature.call('machine.commands', { repositoryId: 'a'.repeat(16) })).toEqual({
      ok: true,
      data: {
        commands: [
          { name: '$cwd', description: await realpath(repo), source: 'extension' },
          projected,
        ],
      },
    })
    expect(await feature.call('machine.commands', {})).toEqual({
      ok: true,
      data: {
        commands: [
          { name: '$cwd', description: await realpath(root), source: 'extension' },
          projected,
        ],
      },
    })
    expect(await feature.call('machine.commands', { repositoryId: 'b'.repeat(16) })).toEqual(
      error('bad-request'),
    )
    for (const params of [{ repositoryId: repo }, { cwd: repo }, { laneId }])
      expect(await feature.call('machine.commands', params)).toEqual(error('bad-request'))
    generation++
    commands = [{ name: 'x', source: 'native' }]
    expect(await feature.call('machine.commands', {})).toMatchObject({
      error: { code: 'internal', message: expect.stringContaining('protocol error') },
    })
    commands = Array(2001).fill({ name: 'x', source: 'prompt' })
    expect(await feature.call('machine.commands', {})).toEqual(error('too-large'))
  })
  it('returns only provider names and readiness, not diagnostics or credentials', async () => {
    expect(await feature.call('machine.providers', {})).toEqual({
      ok: true,
      data: {
        providers: [
          { id: 'provider', name: 'Provider', status: 'ready' },
          { id: 'pi-claude-cli', name: 'Claude CLI', status: 'not_ready' },
        ],
      },
    })
  })
  it('is stateless and project skills win over global skills', async () => {
    const project = join(repo, '.pi', 'skills', 'demo')
    await mkdir(project, { recursive: true })
    await writeFile(join(project, 'SKILL.md'), 'project')
    commands.push(command(join(project, 'SKILL.md'), 'project'))
    expect(await feature.call('skills.list', { laneId })).toEqual({
      ok: true,
      data: {
        skills: [
          {
            name: 'demo',
            description: 'Example',
            scope: 'project',
            files: [{ path: 'SKILL.md', size: 7 }],
          },
        ],
      },
    })
    expect(await read({ name: 'demo', laneId })).toEqual({
      ok: true,
      data: { binary: false, size: 7, content: 'project' },
    })
    expect(await read()).toEqual({ ok: true, data: { binary: false, size: 6, content: 'global' } })
    commands.reverse()
    expect(await read({ name: 'demo', laneId })).toEqual({
      ok: true,
      data: { binary: false, size: 7, content: 'project' },
    })
  })
  it('leaves file lists out once an answer would outgrow its budget, never cutting one short', async () => {
    const located = (name: string) => ({
      skill: { name, description: 'Example', scope: 'user' as const },
      file: join(bundle, 'SKILL.md'),
      root: bundle,
    })
    const files = [{ path: 'SKILL.md', size: 6 }]
    const room = Buffer.byteLength(JSON.stringify(files))
    expect(await skillsWithFiles([located('a'), located('b')], room)).toEqual([
      { ...located('a').skill, files },
      located('b').skill,
    ])
  })
  it('lists every file Export copies, with sizes, and a loose skill as its one file', async () => {
    await mkdir(join(bundle, 'references', 'deep'), { recursive: true })
    await writeFile(join(bundle, 'references', 'a.md'), 'abc')
    await writeFile(join(bundle, 'references', 'deep', 'b.json'), '{}')
    await mkdir(join(bundle, '.cache'))
    await writeFile(join(bundle, '.cache', 'x'), 'x')
    await symlink(repo, join(bundle, 'linked'))
    const loose = join(root, 'global', 'loose.md')
    await writeFile(loose, 'loose')
    commands.push({ ...command(loose), name: 'skill:loose' })
    expect(await feature.call('skills.list', {})).toEqual({
      ok: true,
      data: {
        skills: [
          {
            name: 'demo',
            description: 'Example',
            scope: 'user',
            files: [
              { path: 'SKILL.md', size: 6 },
              { path: 'references/a.md', size: 3 },
              { path: 'references/deep/b.json', size: 2 },
            ],
          },
          {
            name: 'loose',
            description: 'Example',
            scope: 'user',
            files: [{ path: 'loose.md', size: 5 }],
          },
        ],
      },
    })
  })
  it.each(['../x', '/etc/passwd', 'a/../x', '.git/config', 'a\0b', 'a\\b'])(
    'refuses path %s',
    async (file) => {
      expect(await read({ name: 'demo', file })).toEqual(error('bad-request'))
    },
  )
  it('rejects unknown names and non-regular files', async () => {
    expect(await read({ name: 'unknown' })).toEqual(error('bad-request'))
    await mkdir(join(bundle, 'folder'))
    expect(await read({ name: 'demo', file: 'folder' })).toEqual(error('bad-request'))
  })
  it('never reads a non-regular descriptor', async () => {
    const actual = await vi.importActual<typeof fsPromises>('node:fs/promises')
    const didRead = vi.fn()
    vi.mocked(fsPromises.open).mockImplementation(async (path, flags) => {
      const fd = await actual.open(path, flags)
      vi.spyOn(fd, 'read').mockImplementation(async () => {
        didRead()
        throw new Error('read refused')
      })
      return fd
    })
    await mkdir(join(bundle, 'dir'))
    expect(await read({ name: 'demo', file: 'dir' })).toEqual(error('bad-request'))
    expect(didRead).not.toHaveBeenCalled()
    vi.mocked(fsPromises.open).mockImplementation(actual.open)
  })
  it('rejects both file and parent symlink escapes', async () => {
    await writeFile(join(root, 'outside'), 'private')
    await symlink(join(bundle, 'SKILL.md'), join(bundle, 'inside-link'))
    expect(await read({ name: 'demo', file: 'inside-link' })).toEqual(error('bad-request'))
    await symlink(join(root, 'outside'), join(bundle, 'link'))
    await symlink(root, join(bundle, 'parent'))
    expect(await read({ name: 'demo', file: 'link' })).toEqual(error('bad-request'))
    expect(await read({ name: 'demo', file: 'parent/outside' })).toEqual(error('bad-request'))
  })
  it('rechecks descriptor identity and rejects aliases into .git', async () => {
    const originalStat = (await vi.importActual<typeof fsPromises>('node:fs/promises')).stat
    vi.mocked(fsPromises.stat).mockImplementation(async (path) => {
      const info = await originalStat(path)
      info.ino += 1
      return info
    })
    expect(await read()).toEqual(error('bad-request'))
    vi.mocked(fsPromises.stat).mockImplementation(originalStat)
    await mkdir(join(bundle, '.git'))
    await writeFile(join(bundle, '.git', 'config'), 'private')
    await symlink(join(bundle, '.git'), join(bundle, 'alias'))
    expect(await read({ name: 'demo', file: 'alias/config' })).toEqual(error('bad-request'))
  })
  it('rejects project skill paths outside the lane', async () => {
    commands = [command(join(bundle, 'SKILL.md'), 'project')]
    expect(await read({ name: 'demo', laneId })).toEqual(error('bad-request'))
    expect(await feature.call('skills.list', { laneId })).toEqual(error('bad-request'))
  })
  it('rejects unknown, removed, inactive-repository and escaped lanes', async () => {
    expect(await read({ name: 'demo', laneId: randomUUID() })).toEqual(error('unknown-lane'))
    removed = true
    expect(await read({ name: 'demo', laneId })).toEqual(error('unknown-lane'))
    removed = false
    active = false
    vi.mocked(fsPromises.realpath).mockClear()
    expect(await read({ name: 'demo', laneId })).toEqual(error('unknown-lane'))
    expect(fsPromises.realpath).not.toHaveBeenCalled()
    active = true
    cwd = root
    expect(await read({ name: 'demo', laneId })).toEqual(error('unknown-lane'))
  })
  it('caps text at exactly 2 MiB and labels binary files', async () => {
    await writeFile(join(bundle, 'large'), Buffer.alloc(2 * 1024 * 1024, 65))
    const atLimit = await read({ name: 'demo', file: 'large' })
    expect(atLimit.ok).toBe(true)
    await writeFile(join(bundle, 'large'), Buffer.alloc(2 * 1024 * 1024 + 1, 65))
    expect(await read({ name: 'demo', file: 'large' })).toEqual(error('too-large'))
    await writeFile(join(bundle, 'binary'), Buffer.from([0, 1, 2]))
    await writeFile(join(bundle, 'invalid-utf8'), Buffer.from([255]))
    expect(await read({ name: 'demo', file: 'invalid-utf8' })).toEqual({
      ok: true,
      data: { binary: true, size: 1 },
    })
    expect(await read({ name: 'demo', file: 'binary' })).toEqual({
      ok: true,
      data: { binary: true, size: 3 },
    })
  })
  it('bounds reads when a file grows after fstat', async () => {
    const actual = await vi.importActual<typeof fsPromises>('node:fs/promises')
    vi.mocked(fsPromises.open).mockImplementation(async (path, flags) => {
      const fd = await actual.open(path, flags)
      const original = fd.stat.bind(fd)
      vi.spyOn(fd, 'stat').mockImplementation(async () => {
        const info = await original()
        await actual.appendFile(path, 'extra')
        return info
      })
      return fd
    })
    expect(await read()).toEqual(error('too-large'))
    vi.mocked(fsPromises.open).mockImplementation(actual.open)
  })
  it('caps models at 1000 and skills at 500, without silent truncation', async () => {
    models = Array.from({ length: 1000 }, () => model)
    expect((await feature.call('machine.models', {})).ok).toBe(true)
    generation++
    models.push(model)
    expect(await feature.call('machine.models', {})).toEqual(error('too-large'))
    commands = Array.from({ length: 500 }, () => command(join(bundle, 'SKILL.md')))
    expect((await feature.call('skills.list', {})).ok).toBe(true)
    generation++
    commands.push(command(join(bundle, 'SKILL.md')))
    expect(await feature.call('skills.list', {})).toEqual(error('too-large'))
    generation++
    commands = Array.from({ length: 2001 }, () => ({ source: 'extension' }))
    expect(await feature.call('skills.list', {})).toEqual(error('too-large'))
  })
  it('rejects oversize child output and malformed or failed responses with fixed errors', async () => {
    payload = 'x'.repeat(2 * 1024 * 1024 + 1)
    expect(await feature.call('machine.models', {})).toEqual(error('too-large'))
    const config = { ok: true, data: { models: [], source: 'config' } }
    payload = 'private invalid output'
    expect(await feature.call('machine.models', { partial: true })).toEqual(config)
    payload = JSON.stringify({ id: 'feature', type: 'response', success: false, error: 'private' })
    expect(await feature.call('machine.models', { partial: true })).toEqual(config)
  })
  it('releases the queue when an inspection never settles', async () => {
    vi.useFakeTimers()
    onTestFinished(() => {
      vi.useRealTimers()
    })
    let calls = 0
    const stalled = createSkillsFeature(
      {
        home: root,
        env: {},
        log: () => {},
        store: { getLane: () => null, listRepositories: () => [] },
      },
      {
        inspect: () =>
          calls++ === 0 ? new Promise<never>(() => {}) : Promise.reject(new Error('x')),
      },
    )
    const first = stalled.call('machine.providers', {})
    await vi.advanceTimersByTimeAsync(0)
    expect(calls).toBe(1)
    const second = stalled.call('machine.models', { partial: true })
    await vi.advanceTimersByTimeAsync(INSPECTION_DEADLINE_MS)
    expect(await first).toEqual(
      error('internal', 'Feature probe timed out during inspection after 20s; try again shortly.'),
    )
    expect(await second).toEqual({ ok: true, data: { models: [], source: 'config' } })
    expect(calls).toBe(2)
  })
  it('serializes provider probes', async () => {
    let inFlight = 0
    let peak = 0
    const serial = createSkillsFeature(
      {
        home: root,
        env: {},
        log: () => {},
        store: { getLane: () => null, listRepositories: () => [] },
      },
      {
        inspect: async () => {
          peak = Math.max(peak, ++inFlight)
          await new Promise((r) => setTimeout(r, 10))
          inFlight--
          throw new Error('probe')
        },
      },
    )
    await Promise.all([serial.call('machine.providers', {}), serial.call('machine.providers', {})])
    expect(peak).toBe(1)
  })
  it('queues concurrent probes instead of failing them, with a bounded queue', async () => {
    const both = await Promise.all([
      feature.call('machine.models', {}),
      feature.call('machine.providers', {}),
    ])
    expect(both.map((r) => r.ok)).toEqual([true, true])
    const burst = await Promise.all(
      Array.from({ length: 9 }, () => feature.call('machine.providers', {})),
    )
    expect(burst.filter((r) => r.ok)).toHaveLength(8)
    expect(burst.filter((r) => !r.ok)).toEqual([
      error('internal', 'The feature probe queue is full; try again shortly.'),
    ])
  })
})

it('serves machine.claude under the existing read capability with strict empty params', async () => {
  expect(feature.capability).toBe('skills.read')
  expect(feature.methods).toContain('machine.claude')
  expect(await feature.call('machine.claude', {})).toEqual({
    ok: true,
    data: { provider: 'missing', cli: 'missing', auth: 'unknown' },
  })
  expect(await feature.call('machine.claude', { extra: true })).toEqual(error('bad-request'))
  expect(feature.methods).toContain('machine.claudeUsage')
  expect(await feature.call('machine.claudeUsage', { force: 1 })).toEqual(error('bad-request'))
})

it('serves machine.claudeUsage for live lanes only, outside the pi probe queue', async () => {
  expect(await feature.call('machine.claudeUsage', {})).toEqual(error('unsupported'))
  const reads: unknown[][] = []
  const usage = createSkillsFeature(
    {
      home: root,
      env: {},
      log: () => {},
      store: { getLane: (id) => (id === laneId ? lane() : null), listRepositories: () => [] },
    },
    {
      // A stalled pi probe must not hold plan usage behind it.
      inspect: () => new Promise<never>(() => {}),
      claudeUsage: async (...args) => {
        reads.push(args)
        return { ok: false, error: 'no-usage' }
      },
    },
  )
  void usage.call('machine.models', {})
  expect(await usage.call('machine.claudeUsage', { laneId, force: true })).toEqual({
    ok: true,
    data: { ok: false, error: 'no-usage' },
  })
  expect(await usage.call('machine.claudeUsage', {})).toEqual({
    ok: true,
    data: { ok: false, error: 'no-usage' },
  })
  expect(reads).toEqual([
    [laneId, true],
    [undefined, false],
  ])
  expect(await usage.call('machine.claudeUsage', { laneId: randomUUID() })).toEqual(
    error('unknown-lane'),
  )
  removed = true
  expect(await usage.call('machine.claudeUsage', { laneId })).toEqual(error('unknown-lane'))
  expect(reads).toHaveLength(2)
})

it('will not follow a replaced skill directory after indexing it', async () => {
  expect((await feature.call('skills.list', {})).ok).toBe(true)
  const redirected = join(root, 'redirected')
  await mkdir(redirected)
  await writeFile(join(redirected, 'SKILL.md'), 'elsewhere')
  await rm(bundle, { recursive: true })
  await symlink(redirected, bundle)
  expect(await read()).toEqual(error('bad-request'))
})
