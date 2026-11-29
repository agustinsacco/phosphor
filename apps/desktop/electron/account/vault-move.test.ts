import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createVault } from './vault'
import { deferred, fakeCipher, fakeSeal, USER } from './__fixtures__/fakes'

/**
 * One storage on every OS: the refresh token lives in an owner-only file, and a
 * token an older build sealed with the OS keychain is moved out of it once.
 */

let root: string
let dir: string
beforeEach(() => {
  root = mkdtempSync(join(realpathSync(tmpdir()), 'phx-vault-move-'))
  dir = join(root, 'account')
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const PROFILE = JSON.stringify({ v: 1, user: USER })
const sealedFor = (userId: string, refreshToken: string) =>
  fakeSeal(JSON.stringify({ v: 1, userId, refreshToken }))
function seed(files: Record<string, string | Buffer>): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  for (const [name, data] of Object.entries(files))
    writeFileSync(join(dir, name), data, { mode: 0o600 })
}
const listed = () => readdirSync(dir).sort()
const mode = (name: string) => statSync(join(dir, name)).mode & 0o777

function spied() {
  const fake = fakeCipher({ ok: true, kind: 'keychain' })
  return {
    ...fake,
    storage: vi.spyOn(fake.cipher, 'storage'),
    decrypt: vi.spyOn(fake.cipher, 'decrypt'),
  }
}

describe('one file storage on every OS', () => {
  it('saves and reads a plain 0600 token without asking the keychain anything', async () => {
    const { cipher, storage, decrypt } = spied()
    const vault = createVault(dir, cipher)
    expect(await vault.save(USER, 'refresh-1')).toBe(true)
    expect(listed()).toEqual(['profile.json', 'session.txt'])
    expect(mode('session.txt')).toBe(0o600)
    expect(statSync(dir).mode & 0o777).toBe(0o700)
    expect(vault.savedMode()).toBe('file')
    expect(await vault.readToken(USER.id)).toBe('refresh-1')
    expect(storage).not.toHaveBeenCalled()
    expect(decrypt).not.toHaveBeenCalled()
  })

  it('replaces an older keychain token on save without decrypting it', async () => {
    seed({ 'profile.json': PROFILE, 'session.bin': sealedFor(USER.id, 'refresh-old') })
    const { cipher, storage, decrypt } = spied()
    const vault = createVault(dir, cipher)
    expect(await vault.save(USER, 'refresh-new')).toBe(true)
    expect(listed()).toEqual(['profile.json', 'session.txt'])
    expect(await vault.readToken(USER.id)).toBe('refresh-new')
    expect(storage).not.toHaveBeenCalled()
    expect(decrypt).not.toHaveBeenCalled()
  })
})

describe('moving a keychain token to the file', () => {
  it('decrypts once, writes the file, removes the old one, then never asks again', async () => {
    seed({ 'profile.json': PROFILE, 'session.bin': sealedFor(USER.id, 'refresh-1') })
    const { cipher, state } = spied()
    const log = vi.fn()
    const vault = createVault(dir, cipher, { log })
    expect(vault.savedMode()).toBe('keyring')
    expect(await vault.readToken(USER.id)).toBe('refresh-1')
    expect(listed()).toEqual(['profile.json', 'session.txt'])
    expect(readFileSync(join(dir, 'session.txt'), 'utf8')).toBe('refresh-1')
    expect(mode('session.txt')).toBe(0o600)
    expect(log.mock.calls).toEqual([['moved the saved sign-in out of the keychain']])
    expect(await vault.readToken(USER.id)).toBe('refresh-1')
    expect(state.decrypts).toBe(1)
  })

  it('after a crash between the two writes, the file wins and the old token goes undecrypted', async () => {
    seed({
      'profile.json': PROFILE,
      'session.txt': 'refresh-file',
      'session.bin': sealedFor(USER.id, 'refresh-old'),
    })
    const { cipher, storage, decrypt } = spied()
    const vault = createVault(dir, cipher)
    expect(vault.savedMode()).toBe('file')
    expect(await vault.readToken(USER.id)).toBe('refresh-file')
    expect(listed()).toEqual(['profile.json', 'session.txt'])
    expect(storage).not.toHaveBeenCalled()
    expect(decrypt).not.toHaveBeenCalled()
  })

  it('with both files left behind, a sign-out still gets the token to revoke', async () => {
    seed({
      'profile.json': PROFILE,
      'session.txt': 'refresh-file',
      'session.bin': Buffer.from('a keyring that went away'),
    })
    const vault = createVault(dir, spied().cipher)
    const read = vault.readToken(USER.id)
    vault.clear()
    expect(listed()).toEqual([])
    expect(await read).toBe('refresh-file')
  })

  it('keeps every file when the keychain refuses, so a retry can still move it', async () => {
    const sealed = sealedFor(USER.id, 'refresh-1')
    seed({ 'profile.json': PROFILE, 'session.bin': sealed })
    const { cipher } = spied()
    const denied = { ...cipher, decrypt: () => Promise.reject(new Error('denied')) }
    await expect(createVault(dir, denied).readToken(USER.id)).rejects.toThrow(
      'the saved sign-in could not be decrypted',
    )
    expect(listed()).toEqual(['profile.json', 'session.bin'])
    expect(readFileSync(join(dir, 'session.bin'))).toEqual(sealed)
  })

  it('writes nothing when a sign-out removed the files while the keychain was asked', async () => {
    seed({ 'profile.json': PROFILE, 'session.bin': sealedFor(USER.id, 'refresh-1') })
    const { cipher, state } = spied()
    const vault = createVault(dir, cipher)
    const prompt = deferred<void>()
    state.gate = prompt.promise
    const read = vault.readToken(USER.id)
    vault.clear()
    prompt.resolve()
    // The token still reaches the caller, which revokes it.
    expect(await read).toBe('refresh-1')
    expect(listed()).toEqual([])
  })

  it('keeps a newer sign-in saved while the keychain was asked', async () => {
    seed({ 'profile.json': PROFILE, 'session.bin': sealedFor(USER.id, 'refresh-old') })
    const { cipher, state } = spied()
    const vault = createVault(dir, cipher)
    const prompt = deferred<void>()
    state.gate = prompt.promise
    const read = vault.readToken(USER.id)
    expect(await vault.save(USER, 'refresh-new')).toBe(true)
    prompt.resolve()
    expect(await read).toBe('refresh-old')
    expect(readFileSync(join(dir, 'session.txt'), 'utf8')).toBe('refresh-new')
    expect(listed()).toEqual(['profile.json', 'session.txt'])
  })
})
