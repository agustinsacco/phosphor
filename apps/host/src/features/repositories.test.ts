import { mkdtemp, mkdir, writeFile, readFile, rm, symlink, stat, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { readOwnerFolders, writeOwnerFolders } from '../config/folders-file'
import { openStore, type HostStore } from '../lanes/store'
import { createRepositories, homeDirectory } from './repositories'
import * as fs from 'node:fs/promises'
import * as fsSync from 'node:fs'
vi.mock('node:fs', { spy: true })
vi.mock('node:fs/promises', { spy: true })
let home: string, configPath: string, store: HostStore
let service: ReturnType<typeof createRepositories>
let busy = false
const changed = vi.fn()
beforeEach(async () => {
  vi.mocked(fs.open).mockReset()
  home = await realpath(await mkdtemp(join(tmpdir(), 'host-folders-')))
  configPath = join(home, 'config.json')
  await mkdir(join(home, 'original'))
  await mkdir(join(home, 'Projects'))
  await mkdir(join(home, '.hidden'))
  await writeFile(
    configPath,
    JSON.stringify({
      version: 1,
      pi: { executable: '/usr/bin/pi' },
      repositories: [join(home, 'original')],
      contextBudget: '400k',
    }),
    { mode: 0o600 },
  )
  store = await openStore(join(home, 'state'), process.getuid?.())
  store.syncRepositories([join(home, 'original')])
  busy = false
  changed.mockClear()
  service = createRepositories({
    home,
    configPath,
    uid: process.getuid?.(),
    store,
    live: () => busy,
    changed,
  })
})
afterEach(async () => {
  vi.restoreAllMocks()
  store.close()
  await rm(home, { recursive: true, force: true })
})
it('confines every canonical folder to home and refuses escaped symlinks', async () => {
  await symlink(tmpdir(), join(home, 'escape'))
  await expect(homeDirectory(home, 'escape')).rejects.toThrow()
  await expect(homeDirectory(home, '../')).rejects.toThrow()
  expect((await homeDirectory(home, 'Projects')).full).toBe(join(home, 'Projects'))
  const listed = await service.feature.call('machine.folders.list', {})
  expect(listed.ok).toBe(true)
  expect(JSON.stringify(listed)).not.toContain('.hidden')
  expect(JSON.stringify(listed)).not.toContain('escape')
  // Hidden folders only when asked: an older Desktop refuses a listing holding one.
  const hidden = await service.feature.call('machine.folders.list', { hidden: true })
  expect(JSON.stringify(hidden)).toContain('"name":".hidden"')
  expect(JSON.stringify(hidden)).not.toContain('escape')
  expect(await service.feature.call('machine.folders.list', { path: '.hidden' })).toMatchObject({
    ok: true,
    data: { path: '.hidden', entries: [] },
  })
})
it('creates one folder under an existing home folder, never escaping or overwriting', async () => {
  const create = (path: string, allowed = true) =>
    service.execute({ type: 'host.repositories.createFolder', path }, () => allowed)
  expect(await create('Projects/new-app')).toEqual({ ok: true })
  expect((await stat(join(home, 'Projects', 'new-app'))).isDirectory()).toBe(true)
  expect(await create('.hidden/.inner')).toEqual({ ok: true })
  expect(await create('top')).toEqual({ ok: true })
  expect(await create('Projects/new-app')).toEqual({ ok: false, code: 'conflict' })
  await writeFile(join(home, 'Projects', 'file'), '')
  expect(await create('Projects/file')).toEqual({ ok: false, code: 'conflict' })
  expect(await create('missing/child')).toEqual({ ok: false, code: 'bad-request' })
  await symlink(tmpdir(), join(home, 'escape'))
  expect(await create('escape/inside-tmp')).toEqual({ ok: false, code: 'bad-request' })
  expect(await create('Projects/refused', false)).toEqual({ ok: false, code: 'forbidden' })
  await expect(stat(join(home, 'Projects', 'refused'))).rejects.toThrow()
  // Creating is not adding: the config and the repository list are untouched.
  expect(JSON.parse(await readFile(configPath, 'utf8')).repositories).toEqual([
    join(home, 'original'),
  ])
  expect(changed).not.toHaveBeenCalled()
})
it('writes config atomically, preserves other fields, and only then updates roots and snapshots', async () => {
  const added = await service.execute(
    { type: 'host.repositories.add', path: 'Projects' },
    () => true,
  )
  expect(added.ok).toBe(true)
  expect(JSON.parse(await readFile(configPath, 'utf8'))).toMatchObject({
    contextBudget: '400k',
    repositories: [join(home, 'original'), join(home, 'Projects')],
  })
  expect((await stat(configPath)).mode & 0o777).toBe(0o600)
  expect(changed).toHaveBeenCalledTimes(1)
  expect(
    await service.execute({ type: 'host.repositories.add', path: 'Projects' }, () => true),
  ).toEqual({ ok: false, code: 'conflict' })
})
it('never updates the store or config after an atomic rename fails', async () => {
  const before = await readFile(configPath, 'utf8')
  vi.mocked(fsSync.renameSync).mockImplementationOnce(() => {
    throw new Error('disk refused')
  })
  expect(
    (await service.execute({ type: 'host.repositories.add', path: 'Projects' }, () => true)).ok,
  ).toBe(false)
  expect(await readFile(configPath, 'utf8')).toBe(before)
  expect(store.listRepositories()).toHaveLength(1)
  expect(changed).not.toHaveBeenCalled()
})
it('refuses capability loss, disabled changes and live repositories', async () => {
  const id = store.listRepositories()[0]?.id
  if (!id) throw new Error('fixture')
  busy = true
  expect(
    await service.execute({ type: 'host.repositories.remove', repositoryId: id }, () => true),
  ).toEqual({ ok: false, code: 'busy' })
  expect(
    await service.execute({ type: 'host.repositories.add', path: 'Projects' }, () => false),
  ).toEqual({ ok: false, code: 'forbidden' })
  const config = JSON.parse(await readFile(configPath, 'utf8'))
  config.allowRepositoryChanges = false
  await writeFile(configPath, JSON.stringify(config))
  expect(await service.feature.call('machine.folders.list', {})).toMatchObject({
    ok: false,
    error: { code: 'forbidden' },
  })
  expect(
    await service.execute({ type: 'host.repositories.createFolder', path: 'new' }, () => true),
  ).toEqual({ ok: false, code: 'forbidden' })
  await expect(stat(join(home, 'new'))).rejects.toThrow()
})

it('refuses a permission change during the atomic write before rename', async () => {
  const before = await readFile(configPath, 'utf8')
  let allowed = true
  const original = (await vi.importActual<typeof fs>('node:fs/promises')).open
  vi.spyOn(fs, 'open').mockImplementation(async (...args: Parameters<typeof fs.open>) => {
    const handle = await original(...args)
    const sync = handle.sync.bind(handle)
    vi.spyOn(handle, 'sync').mockImplementation(async () => {
      await sync()
      allowed = false
    })
    return handle
  })
  expect(
    await service.execute({ type: 'host.repositories.add', path: 'Projects' }, () => allowed),
  ).toEqual({ ok: false, code: 'forbidden' })
  expect(await readFile(configPath, 'utf8')).toBe(before)
  expect(changed).not.toHaveBeenCalled()
})

it('bounds folder listings and configured repository count', async () => {
  await Promise.all(Array.from({ length: 501 }, (_v, i) => mkdir(join(home, `folder-${i}`))))
  const result = await service.feature.call('machine.folders.list', {})
  expect(result).toMatchObject({ ok: true, data: { truncated: true } })
  if (
    !result.ok ||
    typeof result.data !== 'object' ||
    result.data === null ||
    !('entries' in result.data)
  )
    throw new Error('result')
  expect(result.data.entries).toHaveLength(500)
  const config = JSON.parse(await readFile(configPath, 'utf8'))
  config.repositories = Array(64).fill(join(home, 'original'))
  await writeFile(configPath, JSON.stringify(config))
  expect(
    await service.execute({ type: 'host.repositories.add', path: 'Projects' }, () => true),
  ).toEqual({ ok: false, code: 'too-many-requests' })
})

it.each(['symlink', 'directory'])(
  'refuses a %s swap during config preparation before committing or publishing',
  async (swap) => {
    const outside = await realpath(await mkdtemp(join(tmpdir(), 'outside-home-')))
    const before = await readFile(configPath, 'utf8')
    const original = (await vi.importActual<typeof fs>('node:fs/promises')).open
    vi.spyOn(fs, 'open').mockImplementation(async (...args: Parameters<typeof fs.open>) => {
      const handle = await original(...args)
      const sync = handle.sync.bind(handle)
      vi.spyOn(handle, 'sync').mockImplementation(async () => {
        await sync()
        await fs.rename(join(home, 'Projects'), join(home, 'moved'))
        if (swap === 'symlink') await symlink(outside, join(home, 'Projects'))
        else await mkdir(join(home, 'Projects'))
      })
      return handle
    })
    try {
      expect(
        (await service.execute({ type: 'host.repositories.add', path: 'Projects' }, () => true)).ok,
      ).toBe(false)
      expect(await readFile(configPath, 'utf8')).toBe(before)
      expect(store.listRepositories()).toHaveLength(1)
      expect(changed).not.toHaveBeenCalled()
      expect(() =>
        store.syncRepositories([join(home, 'Projects')], undefined, {
          home,
          expected: { path: join(home, 'Projects'), dev: 0, ino: 0 },
        }),
      ).toThrow()
      // Hand-configured roots outside home remain supported at startup.
      expect(store.syncRepositories([outside])[0]?.path).toBe(outside)
    } finally {
      await rm(outside, { recursive: true, force: true })
    }
  },
)

it('removes the last folder and can add the first folder to the empty config', async () => {
  const id = store.listRepositories()[0]?.id
  if (!id) throw new Error('fixture')
  expect(
    await service.execute({ type: 'host.repositories.remove', repositoryId: id }, () => true),
  ).toEqual({ ok: true })
  expect(JSON.parse(await readFile(configPath, 'utf8')).repositories).toEqual([])
  expect(store.listRepositories()).toEqual([])
  expect(
    (await service.execute({ type: 'host.repositories.add', path: 'Projects' }, () => true)).ok,
  ).toBe(true)
  expect(store.listRepositories()).toHaveLength(1)
})
it('reorders the config and lists repositories in that order, keeping inactive entries in place', async () => {
  await mkdir(join(home, 'third'))
  await symlink(join(home, 'third'), join(home, 'third-link'))
  const missing = join(home, 'missing')
  const config = JSON.parse(await readFile(configPath, 'utf8'))
  config.repositories = [
    join(home, 'original'),
    missing,
    join(home, 'Projects'),
    join(home, 'third-link'),
  ]
  await writeFile(configPath, JSON.stringify(config), { mode: 0o600 })
  store.syncRepositories(config.repositories)
  const [original, projects, third] = store.listRepositories().map((r) => r.id)
  expect(store.listRepositories().map((r) => r.name)).toEqual(['original', 'Projects', 'third'])
  const order = (repositoryIds: string[], allowed = true) =>
    service.execute({ type: 'host.repositories.order', repositoryIds }, () => allowed)
  expect(await order([third!, original!, projects!])).toEqual({ ok: true })
  expect(JSON.parse(await readFile(configPath, 'utf8'))).toMatchObject({
    contextBudget: '400k',
    // The missing folder keeps its slot; the symlink keeps the spelling the user wrote.
    repositories: [
      join(home, 'third-link'),
      missing,
      join(home, 'original'),
      join(home, 'Projects'),
    ],
  })
  expect(store.listRepositories().map((r) => r.name)).toEqual(['third', 'original', 'Projects'])
  expect(changed).toHaveBeenCalledTimes(1)
  // A stale list, a stranger or a missing repository is a conflict and writes nothing.
  for (const ids of [
    [original!, projects!],
    [original!, projects!, third!, 'aaaaaaaaaaaaaaaa'],
  ])
    expect(await order(ids)).toEqual({ ok: false, code: 'conflict' })
  expect(await order([original!, projects!, third!], false)).toEqual({
    ok: false,
    code: 'forbidden',
  })
  expect(store.listRepositories().map((r) => r.name)).toEqual(['third', 'original', 'Projects'])
  expect(changed).toHaveBeenCalledTimes(1)
})
it('lists repositories in config order, not the order they were first added', () => {
  const a = join(home, 'original')
  const b = join(home, 'Projects')
  store.syncRepositories([a, b])
  expect(store.listRepositories().map((r) => r.name)).toEqual(['original', 'Projects'])
  expect(store.syncRepositories([b, a]).map((r) => r.name)).toEqual(['Projects', 'original'])
  expect(store.listRepositories().map((r) => r.name)).toEqual(['Projects', 'original'])
})

it('serializes overlapping adds from catalog and legacy callers, past a refusal', async () => {
  const add = (path: string) => service.execute({ type: 'host.repositories.add', path }, () => true)
  const results = await Promise.all([add('Projects'), add('original'), add('.hidden')])
  expect(results).toMatchObject([{ ok: true }, { ok: false, code: 'conflict' }, { ok: true }])
  expect(store.listRepositories().map((r) => r.name)).toEqual(['original', 'Projects', '.hidden'])
})

it.each([false, true])(
  'keeps sandbox roots after a legacy folder add (local=%s)',
  async (local) => {
    const sandbox = join(home, 'sandbox')
    await mkdir(sandbox)
    const { writeOwnerFolders, readOwnerFolders } = await import('../config/folders-file')
    const original = join(home, 'original')
    writeOwnerFolders(home, process.getuid?.(), {
      version: 1,
      items: [
        ...(local ? [{ path: original, name: 'original', order: 0 }] : []),
        { path: sandbox, name: 'sandbox', order: 1, sandbox: true },
      ],
    })
    store.syncRepositories([original, sandbox])
    const folders = createRepositories({
      local,
      home,
      configPath,
      uid: process.getuid?.(),
      store,
      live: () => false,
      changed,
    })
    expect(
      await folders.execute({ type: 'host.repositories.add', path: 'Projects' }, () => true),
    ).toMatchObject({ ok: true })
    expect(
      store
        .listRepositories()
        .map((v) => v.path)
        .sort(),
    ).toEqual([original, sandbox, join(home, 'Projects')].sort())
    if (local)
      expect(readOwnerFolders(home, process.getuid?.())?.items.map((i) => i.path)).toContain(
        join(home, 'Projects'),
      )
  },
)

it('runs other folder-record writers in the same queue as folder changes', async () => {
  const order: string[] = []
  let release = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  const first = service.serialize(async () => {
    await held
    order.push('sandbox')
  })
  const add = service
    .execute({ type: 'host.repositories.add', path: 'Projects' }, () => true)
    .then(() => order.push('add'))
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(order).toEqual([])
  release()
  await Promise.all([first, add])
  expect(order).toEqual(['sandbox', 'add'])
})

/**
 * The shape a Mac Host has after Desktop moved its folders to the service: the config lists
 * none, and the owner folders file (folders.json) lists every folder.
 */
async function ownerOnly(local: boolean, names: string[]) {
  const config = JSON.parse(await readFile(configPath, 'utf8')) as Record<string, unknown>
  await writeFile(configPath, JSON.stringify({ ...config, repositories: [] }), { mode: 0o600 })
  const paths = names.map((name) => join(home, name))
  for (const path of paths) await mkdir(path, { recursive: true })
  writeOwnerFolders(home, process.getuid?.(), {
    version: 1,
    items: paths.map((path, order) => ({ path, name: basename(path), order })),
  })
  store.syncRepositories(paths)
  const owned = createRepositories({
    home,
    configPath,
    uid: process.getuid?.(),
    store,
    local,
    live: () => false,
    changed,
  })
  const idOf = (name: string) => {
    const id = store.listRepositories().find((r) => r.path === join(home, name))?.id
    if (!id) throw new Error('fixture')
    return id
  }
  const owner = () =>
    readOwnerFolders(home, process.getuid?.())?.items.map((i) => [i.name, i.order])
  const configured = async () => JSON.parse(await readFile(configPath, 'utf8')).repositories
  return { owned, idOf, owner, configured }
}

it.each([true, false])(
  'removes a folder that only the owner folders file lists (local: %s)',
  async (local) => {
    const { owned, idOf, owner, configured } = await ownerOnly(local, ['original', 'Projects'])
    const repositoryId = idOf('Projects')
    expect(
      await owned.execute({ type: 'host.repositories.remove', repositoryId }, () => true),
    ).toEqual({ ok: true })
    expect(store.listRepositories().map((r) => r.name)).toEqual(['original'])
    expect(owner()).toEqual([['original', 0]])
    expect(await configured()).toEqual([])
  },
)

it.each([true, false])(
  'refuses to add a folder the owner folders file already lists (local: %s)',
  async (local) => {
    const { owned, owner, configured } = await ownerOnly(local, ['original', 'Projects'])
    expect(
      await owned.execute({ type: 'host.repositories.add', path: 'Projects' }, () => true),
    ).toEqual({ ok: false, code: 'conflict' })
    expect(owner()).toEqual([
      ['original', 0],
      ['Projects', 1],
    ])
    expect(await configured()).toEqual([])
  },
)

it('reorders folders that only the owner folders file lists on a local service', async () => {
  const { owned, idOf, owner } = await ownerOnly(true, ['a', 'b', 'c'])
  const order = (names: string[]) =>
    owned.execute({ type: 'host.repositories.order', repositoryIds: names.map(idOf) }, () => true)
  expect(await order(['c', 'a', 'b'])).toEqual({ ok: true })
  expect(owner()).toEqual([
    ['c', 0],
    ['a', 1],
    ['b', 2],
  ])
  expect(store.listRepositories().map((r) => r.name)).toEqual(['c', 'a', 'b'])
  expect(await order(['a', 'b'])).toEqual({ ok: false, code: 'conflict' })
})

it('keeps the owner order when a local service also lists a folder in the config', async () => {
  const { owned, idOf, owner, configured } = await ownerOnly(true, ['a', 'b', 'c'])
  expect((await owned.execute({ type: 'host.repositories.add', path: 'd' }, () => true)).ok).toBe(
    false,
  )
  await mkdir(join(home, 'd'))
  await mkdir(join(home, 'e'))
  for (const path of ['d', 'e'])
    expect((await owned.execute({ type: 'host.repositories.add', path }, () => true)).ok).toBe(true)
  expect(await configured()).toEqual([join(home, 'd'), join(home, 'e')])
  const repositoryIds = ['e', 'a', 'd', 'b', 'c'].map(idOf)
  expect(
    await owned.execute({ type: 'host.repositories.order', repositoryIds }, () => true),
  ).toEqual({ ok: true })
  expect(owner()?.map(([name]) => name)).toEqual(['e', 'a', 'd', 'b', 'c'])
  expect(await configured()).toEqual([join(home, 'e'), join(home, 'd')])
  expect(store.listRepositories().map((r) => r.name)).toEqual(['e', 'a', 'd', 'b', 'c'])
})

it('publishes the requested order when a folder the config lists is offline', async () => {
  const { owned, idOf, configured } = await ownerOnly(true, ['a', 'b'])
  for (const path of ['d', 'e', 'f']) {
    await mkdir(join(home, path))
    expect((await owned.execute({ type: 'host.repositories.add', path }, () => true)).ok).toBe(true)
  }
  await rm(join(home, 'e'), { recursive: true })
  store.syncRepositories(['a', 'b', 'd', 'f'].map((n) => join(home, n)))
  const repositoryIds = ['d', 'f', 'a', 'b'].map(idOf)
  expect(
    await owned.execute({ type: 'host.repositories.order', repositoryIds }, () => true),
  ).toEqual({ ok: true })
  expect(store.listRepositories().map((r) => r.name)).toEqual(['d', 'f', 'a', 'b'])
  expect(await configured()).toEqual(['d', 'f', 'e'].map((n) => join(home, n)))
})

it('refuses to add a folder the owner folders file lists while it is offline', async () => {
  const { owned } = await ownerOnly(true, ['original', 'Projects'])
  const projects = join(home, 'Projects')
  await rm(projects, { recursive: true })
  store.syncRepositories([join(home, 'original')])
  await mkdir(projects)
  expect(
    await owned.execute({ type: 'host.repositories.add', path: 'Projects' }, () => true),
  ).toEqual({ ok: false, code: 'conflict' })
})
