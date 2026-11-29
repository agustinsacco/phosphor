import {
  chmodSync,
  closeSync,
  fstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  realpathSync,
  writeFileSync,
} from 'node:fs'
import type * as FileSystem from 'node:fs'
import { randomBytes } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { vaultPaths } from './vault-files'
import {
  readVaultProfile,
  readVaultToken,
  savedTokenMode,
  saveVaultToken,
  VaultUnreadable,
  type Storage,
  type VaultContext,
} from './vault-token'
import { fakeCipher, fakeSeal, USER } from './__fixtures__/fakes'

vi.mock('node:fs', async (original) => {
  const actual = await original<typeof FileSystem>()
  return {
    ...actual,
    closeSync: vi.fn(actual.closeSync),
    fstatSync: vi.fn(actual.fstatSync),
    openSync: vi.fn(actual.openSync),
    readFileSync: vi.fn(actual.readFileSync),
    readSync: vi.fn(actual.readSync),
  }
})
const real = await vi.importActual<typeof FileSystem>('node:fs')

let root: string
let dir: string
beforeEach(() => {
  root = mkdtempSync(join(realpathSync(tmpdir()), 'phx-vault-token-'))
  dir = join(root, 'account')
})
afterEach(() => {
  vi.resetAllMocks()
  real.rmSync(root, { recursive: true, force: true })
})

const token = () => randomBytes(32).toString('base64url')
const owner = process.getuid?.()
const file = (name: string) => join(dir, name)
const listed = () => readdirSync(dir).sort()
const PROFILE = JSON.stringify({ v: 1, user: USER })

function vault(storage: Storage = { ok: true, kind: 'keychain' }, persist = true) {
  const fake = fakeCipher(storage)
  const log = vi.fn()
  const context: VaultContext = {
    paths: vaultPaths(dir),
    cipher: fake.cipher,
    log,
    uid: () => owner,
    persist,
    excludeFromBackup: () => {},
  }
  return { context, log, ...fake }
}

function seed(files: Record<string, string | Buffer>): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  for (const [name, data] of Object.entries(files)) {
    writeFileSync(file(name), data)
    chmodSync(file(name), 0o600)
  }
  vi.clearAllMocks()
}

const sealed = (userId: string, refreshToken: string) =>
  fakeSeal(JSON.stringify({ v: 1, userId, refreshToken }))

describe('readVaultProfile', () => {
  it('keeps only a GitHub avatar, and reads anything else as no profile', async () => {
    const avatar = 'https://avatars.githubusercontent.com/u/1?v=4'
    seed({ 'profile.json': JSON.stringify({ v: 1, user: { ...USER, avatarUrl: avatar } }) })
    expect(readVaultProfile(vault().context)).toEqual({ ...USER, avatarUrl: avatar })
    seed({ 'profile.json': JSON.stringify({ v: 1, user: { ...USER, avatarUrl: 'http://x/a' } }) })
    expect(readVaultProfile(vault().context)).toEqual(USER)
    seed({ 'profile.json': JSON.stringify({ v: 1, user: { ...USER, email: 7 } }) })
    expect(readVaultProfile(vault().context)).toBeNull()
  })
})

describe('savedTokenMode', () => {
  it('reads presence only, the file winning, and never asks the keychain', async () => {
    const { context, cipher, state } = vault()
    const storage = vi.spyOn(cipher, 'storage')
    expect(savedTokenMode(context)).toBeNull()
    seed({ 'session.bin': 'x' })
    expect(savedTokenMode(context)).toBe('keyring')
    seed({ 'session.bin': 'x', 'session.txt': 'x' })
    expect(savedTokenMode(context)).toBe('file')
    expect(listed()).toEqual(['session.bin', 'session.txt'])
    expect(storage).not.toHaveBeenCalled()
    expect(state.decrypts).toBe(0)
  })
})

// uid and mode bits are POSIX.
describe('readVaultToken', () => {
  it('binds an encrypted token to its user, and a plain one to the saved profile', async () => {
    const secret = token()
    seed({ 'session.bin': sealed(USER.id, secret) })
    const keyring = vault({ ok: true, kind: 'kwallet5' })
    await expect(readVaultToken(keyring.context, 'someone-else')).rejects.toThrow(
      new VaultUnreadable('the saved sign-in belongs to someone else'),
    )
    expect(listed()).toEqual(['session.bin'])

    real.rmSync(dir, { recursive: true })
    seed({ 'profile.json': PROFILE, 'session.txt': token() })
    const plain = vault()
    await expect(readVaultToken(plain.context, 'someone-else')).rejects.toThrow(
      new VaultUnreadable('the saved sign-in file could not be read'),
    )
    expect(readSync).toHaveBeenCalled()
    expect(listed()).toEqual(['profile.json'])
    expect(plain.log.mock.calls).toEqual([['removed an unsafe or unreadable sign-in file']])
  })

  it('reads the plain token from its one validated descriptor, never by path again', async () => {
    const secret = token()
    seed({ 'profile.json': PROFILE, 'session.txt': secret })
    expect(await readVaultToken(vault().context, USER.id)).toBe(secret)
    expect(openSync).toHaveBeenCalledOnce()
    const fd = vi.mocked(openSync).mock.results[0]?.value
    expect(vi.mocked(fstatSync).mock.calls).toEqual([[fd]])
    expect(vi.mocked(readSync).mock.calls.every(([used]) => used === fd)).toBe(true)
    expect(vi.mocked(closeSync).mock.calls).toEqual([[fd]])
    expect(vi.mocked(readFileSync).mock.calls.map(([path]) => path)).toEqual([file('profile.json')])
  })

  it('refuses a plain token that outgrew its fstat size, reading no more than 4097 bytes', async () => {
    for (const size of [4097, 1_000_000]) {
      seed({ 'profile.json': PROFILE, 'session.txt': 'a'.repeat(size) })
      vi.mocked(fstatSync).mockImplementationOnce((fd) => {
        const stat = real.fstatSync(fd)
        stat.size = 4096
        return stat
      })
      const { context, log } = vault()
      await expect(readVaultToken(context, USER.id)).rejects.toThrow(
        new VaultUnreadable('the saved sign-in file could not be read'),
      )
      const read = vi.mocked(readSync).mock.results.map(({ value }) => value as number)
      expect(read.reduce((sum, count) => sum + count, 0)).toBe(4097)
      expect(listed()).toEqual(['profile.json'])
      expect(log.mock.calls).toEqual([['removed an unsafe or unreadable sign-in file']])
    }
  })

  it('refuses an encrypted token that is junk, foreign or empty, keeping it', async () => {
    const cases = [
      [Buffer.from('junk'), 'the saved sign-in could not be decrypted'],
      [sealed('someone-else', token()), 'the saved sign-in belongs to someone else'],
      [sealed(USER.id, ''), 'the saved sign-in is damaged'],
    ] as const
    for (const [bytes, message] of cases) {
      seed({ 'profile.json': PROFILE, 'session.bin': bytes })
      await expect(readVaultToken(vault().context, USER.id)).rejects.toThrow(
        new VaultUnreadable(message),
      )
      expect(listed()).toEqual(['profile.json', 'session.bin'])
    }
  })

  it('reports why the keychain is unavailable only when an encrypted token is present', async () => {
    const { context } = vault({ ok: false, reason: 'no secure storage is available' })
    await expect(readVaultToken(context, USER.id)).rejects.toThrow(
      new VaultUnreadable('the saved sign-in is missing'),
    )
    seed({ 'session.bin': sealed(USER.id, token()) })
    await expect(readVaultToken(context, USER.id)).rejects.toThrow(
      new VaultUnreadable('no secure storage is available'),
    )
    const secret = token()
    seed({ 'profile.json': PROFILE, 'session.txt': secret })
    expect(await readVaultToken(context, USER.id)).toBe(secret)
  })

  it('moves an encrypted token to the file only when saving is on', async () => {
    const secret = token()
    seed({ 'profile.json': PROFILE, 'session.bin': sealed(USER.id, secret) })
    const memory = vault(undefined, false)
    expect(await readVaultToken(memory.context, USER.id)).toBe(secret)
    expect(listed()).toEqual(['profile.json', 'session.bin'])
    const { context, log } = vault()
    expect(await readVaultToken(context, USER.id)).toBe(secret)
    expect(listed()).toEqual(['profile.json', 'session.txt'])
    expect(log.mock.calls).toEqual([['moved the saved sign-in out of the keychain']])
  })

  it('keeps the encrypted token when the new file does not read back, and still answers', async () => {
    const secret = token()
    seed({ 'profile.json': PROFILE, 'session.bin': sealed(USER.id, secret) })
    vi.mocked(openSync).mockImplementationOnce(() => {
      throw Object.assign(new Error('fake EACCES'), { code: 'EACCES' })
    })
    const { context, log } = vault()
    expect(await readVaultToken(context, USER.id)).toBe(secret)
    expect(listed()).toEqual(['profile.json', 'session.bin'])
    expect(log.mock.calls.at(-1)).toEqual(['could not move the saved sign-in out of the keychain'])
  })
})

describe('saveVaultToken', () => {
  it('writes the file and drops an encrypted token without reading it', async () => {
    const secret = token()
    seed({ 'profile.json': PROFILE, 'session.bin': sealed(USER.id, token()) })
    const { context, state } = vault()
    expect(await saveVaultToken(context, { ...USER, name: 'New' }, secret)).toBe(true)
    expect(listed()).toEqual(['profile.json', 'session.txt'])
    expect(readFileSync(file('session.txt'), 'utf8')).toBe(secret)
    expect(readVaultProfile(context)).toEqual({ ...USER, name: 'New' })
    expect(state.decrypts).toBe(0)
  })

  it('saves nothing and clears everything when saving is off', async () => {
    seed({ 'profile.json': PROFILE, 'session.bin': 'x', 'session.txt': 'x', 'avatar.json': 'x' })
    expect(await saveVaultToken(vault(undefined, false).context, USER, token())).toBe(false)
    expect(listed()).toEqual([])
  })
})
