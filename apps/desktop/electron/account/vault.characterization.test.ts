import { randomBytes } from 'node:crypto'
import {
  chmodSync,
  closeSync,
  constants,
  fstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  realpathSync,
  renameSync,
  rmdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import type * as FileSystem from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createVault, VaultUnreadable, type Storage } from './vault'
import { fakeCipher, fakeSeal, USER } from './__fixtures__/fakes'

// Real files, but every call is recorded and any one can be failed on demand.
vi.mock('node:fs', async (original) => {
  const actual = await original<typeof FileSystem>()
  return {
    ...actual,
    chmodSync: vi.fn(actual.chmodSync),
    closeSync: vi.fn(actual.closeSync),
    fstatSync: vi.fn(actual.fstatSync),
    mkdirSync: vi.fn(actual.mkdirSync),
    openSync: vi.fn(actual.openSync),
    readFileSync: vi.fn(actual.readFileSync),
    readSync: vi.fn(actual.readSync),
    renameSync: vi.fn(actual.renameSync),
    rmdirSync: vi.fn(actual.rmdirSync),
    rmSync: vi.fn(actual.rmSync),
    writeFileSync: vi.fn(actual.writeFileSync),
  }
})
const real = await vi.importActual<typeof FileSystem>('node:fs')
const fsSpies = [
  chmodSync,
  closeSync,
  fstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  renameSync,
  rmdirSync,
  rmSync,
  writeFileSync,
].map((spy) => vi.mocked(spy))

/** Forgets fixture calls, keeping a test's own spies and any injected failure. */
function clearFs(): void {
  for (const spy of fsSpies) spy.mockClear()
}

let root: string
let dir: string
beforeEach(() => {
  root = mkdtempSync(join(realpathSync(tmpdir()), 'phx-vault-char-'))
  dir = join(root, 'account')
  vi.clearAllMocks()
})
afterEach(() => {
  vi.resetAllMocks()
  real.rmSync(root, { recursive: true, force: true })
})

const owner = process.getuid?.()
const token = () => randomBytes(32).toString('base64url')
const file = (name: string) => join(dir, name)
const listed = () => readdirSync(dir).sort()
const UNSAFE_REMOVED = 'removed an unsafe or unreadable sign-in file'
const MOVED = 'moved the saved sign-in out of the keychain'

const encryptedFor = (userId: string, refreshToken: string) =>
  fakeSeal(JSON.stringify({ v: 1, userId, refreshToken }))

const fsError = (code?: string) =>
  Object.assign(new Error(`fake ${code ?? 'failure'}`), code ? { code } : {})

/** Every rmSync of a named file throws, with that code (or none); the rest pass through. */
function failRm(failures: Record<string, string | undefined>): void {
  vi.mocked(rmSync).mockImplementation((path, options) => {
    const name = basename(String(path))
    if (name in failures) throw fsError(failures[name])
    real.rmSync(path, options)
  })
}

/** What `act` throws or rejects with. */
async function thrown(act: () => unknown): Promise<unknown> {
  try {
    await act()
  } catch (error) {
    return error
  }
  throw new Error('expected a throw')
}

/** The message of a VaultUnreadable, failing on any other error. */
async function refusal(act: () => unknown): Promise<string> {
  const error = await thrown(act)
  expect(error).toBeInstanceOf(VaultUnreadable)
  return (error as VaultUnreadable).message
}

function vaultFor(
  storage: Storage = { ok: true, kind: 'keychain' },
  uid: () => number | undefined = () => owner,
  persist = true,
) {
  const fake = fakeCipher(storage)
  const log = vi.fn()
  return { vault: createVault(dir, fake.cipher, { log, uid, persist }), log, ...fake }
}

function seed(files: Record<string, string | Buffer>): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  for (const [name, data] of Object.entries(files)) writeFileSync(file(name), data, { mode: 0o600 })
  clearFs()
}

const PROFILE = JSON.stringify({ v: 1, user: USER })

function seedPlain(content: string | Buffer, mode = 0o600): void {
  seed({ 'profile.json': PROFILE, 'session.txt': content })
  chmodSync(file('session.txt'), mode)
  clearFs()
}

function reset(): void {
  real.rmSync(dir, { recursive: true, force: true })
  clearFs()
}

/** The order of writes, renames and removals, with random temp suffixes masked. */
function fileEvents(): string[] {
  const events: [number, string][] = []
  const masked = (path: unknown) => basename(String(path)).replace(/\.[0-9a-f]{12}\.tmp$/, '.tmp')
  vi.mocked(writeFileSync).mock.calls.forEach(([path], i) =>
    events.push([vi.mocked(writeFileSync).mock.invocationCallOrder[i]!, `write ${masked(path)}`]),
  )
  vi.mocked(renameSync).mock.calls.forEach(([from, to], i) =>
    events.push([
      vi.mocked(renameSync).mock.invocationCallOrder[i]!,
      `rename ${masked(from)} ${masked(to)}`,
    ]),
  )
  vi.mocked(rmSync).mock.calls.forEach(([path], i) =>
    events.push([vi.mocked(rmSync).mock.invocationCallOrder[i]!, `rm ${masked(path)}`]),
  )
  return events.sort(([a], [b]) => a - b).map(([, event]) => event)
}

describe('plain token descriptor checks', () => {
  it('opens once, read-only, no-follow and non-blocking, and reads only that descriptor', async () => {
    const secret = token()
    seedPlain(secret)
    expect(await vaultFor().vault.readToken(USER.id)).toBe(secret)
    expect(vi.mocked(openSync).mock.calls).toEqual([
      [file('session.txt'), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK],
    ])
    const fd = vi.mocked(openSync).mock.results[0]?.value
    expect(typeof fd).toBe('number')
    expect(vi.mocked(fstatSync).mock.calls).toEqual([[fd]])
    expect(readSync).toHaveBeenCalled()
    expect(vi.mocked(readSync).mock.calls.every(([used]) => used === fd)).toBe(true)
    expect(vi.mocked(closeSync).mock.calls).toEqual([[fd]])
    expect(vi.mocked(readFileSync).mock.calls.map(([path]) => path)).toEqual([file('profile.json')])
  })

  it.each([0o600, 0o400, 0o700])(
    'accepts a plain token only its owner can reach (%o)',
    async (mode) => {
      const secret = token()
      seedPlain(secret, mode)
      expect(await vaultFor().vault.readToken(USER.id)).toBe(secret)
    },
  )

  it.each([0o640, 0o604, 0o660, 0o620, 0o602, 0o610, 0o601])(
    'refuses any group or other bit (%o) before reading, and removes the file',
    async (mode) => {
      seedPlain(token(), mode)
      const { vault, log } = vaultFor()
      expect(await refusal(() => vault.readToken(USER.id))).toBe(
        'the saved sign-in file could not be read',
      )
      expect(readSync).not.toHaveBeenCalled()
      expect(closeSync).toHaveBeenCalledOnce()
      expect(listed()).toEqual(['profile.json'])
      expect(log.mock.calls).toEqual([[UNSAFE_REMOVED]])
    },
  )

  it('refuses an unknown or different owner before reading', async () => {
    for (const uid of [() => undefined, () => (owner ?? 0) + 1]) {
      seedPlain(token())
      const { vault, log } = vaultFor({ ok: true, kind: 'file' }, uid)
      expect(await refusal(() => vault.readToken(USER.id))).toBe(
        'the saved sign-in file could not be read',
      )
      expect(fstatSync).toHaveBeenCalledOnce()
      expect(readSync).not.toHaveBeenCalled()
      expect(listed()).toEqual(['profile.json'])
      expect(log.mock.calls).toEqual([[UNSAFE_REMOVED]])
    }
  })

  it('refuses a link without following it, and a directory, removing either', async () => {
    const secret = token()
    seedPlain(secret)
    real.rmSync(file('session.txt'))
    writeFileSync(join(root, 'target'), secret, { mode: 0o600 })
    symlinkSync(join(root, 'target'), file('session.txt'))
    clearFs()
    let { vault, log } = vaultFor()
    expect(await refusal(() => vault.readToken(USER.id))).toBe(
      'the saved sign-in file could not be read',
    )
    expect(fstatSync).not.toHaveBeenCalled()
    expect(readSync).not.toHaveBeenCalled()
    expect(listed()).toEqual(['profile.json'])
    expect(readFileSync(join(root, 'target'), 'utf8')).toBe(secret)
    expect(log.mock.calls).toEqual([[UNSAFE_REMOVED]])

    mkdirSync(file('session.txt'))
    clearFs()
    ;({ vault, log } = vaultFor())
    expect(await refusal(() => vault.readToken(USER.id))).toBe(
      'the saved sign-in file could not be read',
    )
    expect(readSync).not.toHaveBeenCalled()
    expect(vi.mocked(rmdirSync).mock.calls).toEqual([[file('session.txt')]])
    expect(listed()).toEqual(['profile.json'])
    expect(log.mock.calls).toEqual([[UNSAFE_REMOVED]])
    expect(closeSync).toHaveBeenCalledOnce()
  })

  it('accepts exactly 4096 bytes and refuses one more before reading', async () => {
    const boundary = 'a'.repeat(4096)
    seedPlain(boundary)
    expect(await vaultFor().vault.readToken(USER.id)).toBe(boundary)
    reset()
    seedPlain('a'.repeat(4097))
    const { vault, log } = vaultFor()
    expect(await refusal(() => vault.readToken(USER.id))).toBe(
      'the saved sign-in file could not be read',
    )
    expect(readSync).not.toHaveBeenCalled()
    expect(listed()).toEqual(['profile.json'])
    expect(log.mock.calls).toEqual([[UNSAFE_REMOVED]])
  })

  it('reads at most 4097 bytes from a descriptor that grew after fstat, and refuses it', async () => {
    seedPlain('a'.repeat(5000))
    vi.mocked(fstatSync).mockImplementationOnce((fd) => {
      const stat = real.fstatSync(fd)
      stat.size = 1
      return stat
    })
    const { vault, log } = vaultFor()
    expect(await refusal(() => vault.readToken(USER.id))).toBe(
      'the saved sign-in file could not be read',
    )
    const yielded = vi.mocked(readSync).mock.results.map(({ value }) => value as number)
    expect(yielded.reduce((sum, count) => sum + count, 0)).toBe(4097)
    expect(listed()).toEqual(['profile.json'])
    expect(log.mock.calls).toEqual([[UNSAFE_REMOVED]])
  })

  it('measures the decoded token: 4096 bytes that are not UTF-8 are refused', async () => {
    seedPlain(Buffer.alloc(4096, 0xff))
    const { vault, log } = vaultFor()
    expect(await refusal(() => vault.readToken(USER.id))).toBe(
      'the saved sign-in file could not be read',
    )
    expect(readSync).toHaveBeenCalled()
    expect(listed()).toEqual(['profile.json'])
    expect(log.mock.calls).toEqual([[UNSAFE_REMOVED]])
  })

  it('binds the plain token to the saved profile, after reading it', async () => {
    const profiles = [null, '{', JSON.stringify({ v: 1, user: { ...USER, id: 'someone-else' } })]
    for (const profile of profiles) {
      seedPlain(token())
      if (profile === null) real.rmSync(file('profile.json'))
      else real.writeFileSync(file('profile.json'), profile)
      const { vault, log } = vaultFor()
      expect(await refusal(() => vault.readToken(USER.id))).toBe(
        'the saved sign-in file could not be read',
      )
      expect(readSync).toHaveBeenCalled()
      expect(readdirSync(dir)).not.toContain('session.txt')
      expect(log.mock.calls).toEqual([[UNSAFE_REMOVED]])
      reset()
    }
    seedPlain(token())
    const { vault } = vaultFor()
    expect(await refusal(() => vault.readToken('someone-else'))).toBe(
      'the saved sign-in file could not be read',
    )
    expect(listed()).toEqual(['profile.json'])
  })
})

describe('one file, and one move out of the keychain', () => {
  it('writes the token before the profile, and drops the encrypted copy between', async () => {
    seed({ 'session.bin': encryptedFor(USER.id, token()) })
    const { vault, state, log } = vaultFor()
    expect(await vault.save(USER, token())).toBe(true)
    expect(fileEvents()).toEqual([
      'write session.txt.tmp',
      'rename session.txt.tmp session.txt',
      'rm session.bin',
      'write profile.json.tmp',
      'rename profile.json.tmp profile.json',
    ])
    expect(vi.mocked(writeFileSync).mock.calls.map(([, , options]) => options)).toEqual([
      { mode: 0o600, flag: 'wx' },
      { mode: 0o600, flag: 'wx' },
    ])
    expect(state.decrypts).toBe(0)
    expect(log).not.toHaveBeenCalled()
  })

  it('checks the token size, in UTF-8 bytes, before any file changes', async () => {
    seed({ 'profile.json': PROFILE, 'session.bin': encryptedFor(USER.id, token()) })
    const { vault } = vaultFor()
    for (const bad of ['', 'é'.repeat(2049)]) {
      expect(await refusal(() => vault.save(USER, bad))).toBe(
        'the sign-in token is too large or empty',
      )
      expect(writeFileSync).not.toHaveBeenCalled()
      expect(rmSync).not.toHaveBeenCalled()
    }
    const boundary = 'é'.repeat(2048)
    expect(await vault.save(USER, boundary)).toBe(true)
    expect(await vault.readToken(USER.id)).toBe(boundary)
  })

  it('with both files, reads the file and removes the encrypted copy unread', async () => {
    const secret = token()
    seedPlain(secret)
    seed({ 'session.bin': encryptedFor(USER.id, token()) })
    const { vault, state, cipher } = vaultFor()
    const storage = vi.spyOn(cipher, 'storage')
    expect(vault.savedMode()).toBe('file')
    expect(await vault.readToken(USER.id)).toBe(secret)
    expect(listed()).toEqual(['profile.json', 'session.txt'])
    expect(openSync).toHaveBeenCalledOnce()
    expect(storage).not.toHaveBeenCalled()
    expect(state.decrypts).toBe(0)
  })

  it('reads the encrypted bytes before asking the keychain, and reports it unavailable', async () => {
    seed({ 'profile.json': PROFILE, 'session.bin': encryptedFor(USER.id, token()) })
    const { vault, state } = vaultFor({ ok: false, reason: 'the system keyring is unavailable' })
    expect(await refusal(() => vault.readToken(USER.id))).toBe('the system keyring is unavailable')
    expect(listed()).toEqual(['profile.json', 'session.bin'])
    expect(vi.mocked(readFileSync).mock.calls.map(([path]) => path)).toEqual([file('session.bin')])
    expect(state.decrypts).toBe(0)
    expect(writeFileSync).not.toHaveBeenCalled()
    expect(rmSync).not.toHaveBeenCalled()
  })

  it('moves a token by writing the file, reading it back, then removing the old one', async () => {
    const secret = token()
    seed({ 'profile.json': PROFILE, 'session.bin': encryptedFor(USER.id, secret) })
    const { vault, state, log } = vaultFor()
    expect(await vault.readToken(USER.id)).toBe(secret)
    expect(fileEvents()).toEqual([
      'write session.txt.tmp',
      'rename session.txt.tmp session.txt',
      'rm session.bin',
    ])
    expect(openSync).toHaveBeenCalledOnce()
    expect(state.decrypts).toBe(1)
    expect(log.mock.calls).toEqual([[MOVED]])
    expect(listed()).toEqual(['profile.json', 'session.txt'])
  })

  it('does not move a token whose saved profile is someone else, keeping the old file', async () => {
    const secret = token()
    seed({
      'profile.json': JSON.stringify({ v: 1, user: { ...USER, id: 'someone-else' } }),
      'session.bin': encryptedFor(USER.id, secret),
    })
    const { vault, log } = vaultFor()
    expect(await vault.readToken(USER.id)).toBe(secret)
    expect(listed()).toEqual(['profile.json', 'session.bin'])
    expect(log.mock.calls).toEqual([
      [UNSAFE_REMOVED],
      ['could not move the saved sign-in out of the keychain'],
    ])
  })
})

describe('cleanup errors and credential-first clear', () => {
  const everything = {
    'session.bin': 'x',
    'session.txt': 'x',
    'profile.json': 'x',
    'avatar.json': 'x',
  }

  it('clears the credentials first, then the profile and the avatar, forcing each', async () => {
    seed(everything)
    vaultFor().vault.clear()
    expect(vi.mocked(rmSync).mock.calls).toEqual(
      ['session.bin', 'session.txt', 'profile.json', 'avatar.json'].map((name) => [
        file(name),
        { force: true },
      ]),
    )
    expect(listed()).toEqual([])
  })

  it('tries every file and reports each that would not go, by code', async () => {
    seed(everything)
    failRm({ 'session.bin': 'EACCES', 'profile.json': undefined })
    const error = await thrown(() => vaultFor().vault.clear())
    expect(error).not.toBeInstanceOf(VaultUnreadable)
    expect((error as Error).message).toBe(
      'could not delete session.bin (EACCES) and profile.json (error)',
    )
    expect(rmSync).toHaveBeenCalledTimes(4)
    expect(listed()).toEqual(['profile.json', 'session.bin'])
  })

  it('a save with saving off clears, and throws when the clear fails', async () => {
    seed(everything)
    failRm({ 'session.txt': 'EPERM' })
    const { vault } = vaultFor(undefined, undefined, false)
    expect(((await thrown(() => vault.save(USER, token()))) as Error).message).toBe(
      'could not delete session.txt (EPERM)',
    )
    expect(listed()).toEqual(['session.txt'])
    expect(writeFileSync).not.toHaveBeenCalled()
  })

  it('a failed write removes its temp file, keeps the old credential and writes no profile', async () => {
    const old = token()
    for (const fail of ['rename', 'write'] as const) {
      seedPlain(old)
      const target = fail === 'rename' ? vi.mocked(renameSync) : vi.mocked(writeFileSync)
      target.mockImplementationOnce(() => {
        throw fsError('EXDEV')
      })
      const { vault } = vaultFor()
      expect(await thrown(() => vault.save({ ...USER, name: 'New' }, token()))).toMatchObject({
        code: 'EXDEV',
      })
      expect(listed()).toEqual(['profile.json', 'session.txt'])
      expect(readFileSync(file('session.txt'), 'utf8')).toBe(old)
      expect(vault.readProfile()).toEqual(USER)
      const temp = vi.mocked(writeFileSync).mock.calls[0]?.[0]
      expect(vi.mocked(rmSync).mock.calls).toEqual([[temp, { force: true }]])
      reset()
    }
  })

  it('reports a refused plain file that will not go, and still closes its descriptor', async () => {
    seedPlain(token(), 0o644)
    failRm({ 'session.txt': 'EBUSY' })
    const { vault, log } = vaultFor()
    expect(await refusal(() => vault.readToken(USER.id))).toBe(
      'the unsafe sign-in file could not be removed',
    )
    expect(vi.mocked(rmdirSync).mock.calls).toEqual([[file('session.txt')]])
    expect(log.mock.calls).toEqual([['could not remove an unsafe sign-in file']])
    expect(closeSync).toHaveBeenCalledOnce()
    expect(listed()).toEqual(['profile.json', 'session.txt'])
  })

  it('surfaces the file error when the encrypted copy will not go', async () => {
    seedPlain(token())
    seed({ 'session.bin': encryptedFor(USER.id, token()) })
    failRm({ 'session.bin': 'EACCES' })
    let { vault, state } = vaultFor()
    expect(await thrown(() => vault.readToken(USER.id))).toMatchObject({ code: 'EACCES' })
    expect(state.decrypts).toBe(0)
    expect(listed()).toEqual(['profile.json', 'session.bin', 'session.txt'])
    reset()

    seed({ 'session.bin': 'junk' })
    failRm({ 'session.bin': 'EACCES' })
    ;({ vault, state } = vaultFor())
    expect(await thrown(() => vault.save(USER, token()))).toMatchObject({ code: 'EACCES' })
    // The token was written first; the profile was not.
    expect(listed()).toEqual(['session.bin', 'session.txt'])
    expect(state.decrypts).toBe(0)
  })
})
