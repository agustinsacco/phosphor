import {
  chmodSync,
  existsSync,
  symlinkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { randomBytes } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createVault, safeStorageCipher, VaultUnreadable, type SafeStorageLike } from './vault'
import { fakeCipher, fakeSeal, USER } from './__fixtures__/fakes'

let root: string
let dir: string
beforeEach(() => {
  root = mkdtempSync(join(realpathSync(tmpdir()), 'phx-vault-'))
  dir = join(root, 'account')
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

function seed(files: Record<string, string>): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  for (const [name, data] of Object.entries(files))
    writeFileSync(join(dir, name), data, { mode: 0o600 })
}

const mode = (path: string) => statSync(path).mode & 0o777

describe('createVault', () => {
  it('keeps a session in two files only the user can read', async () => {
    const vault = createVault(dir, fakeCipher().cipher)
    expect(await vault.save(USER, 'refresh-secret')).toBe(true)
    expect(readdirSync(dir).sort()).toEqual(['profile.json', 'session.txt'])
    expect(mode(dir)).toBe(0o700)
    expect(mode(join(dir, 'profile.json'))).toBe(0o600)
    expect(mode(join(dir, 'session.txt'))).toBe(0o600)
    expect(readFileSync(join(dir, 'profile.json'), 'utf8')).not.toContain('refresh')
    expect(vault.readProfile()).toEqual(USER)
    expect(await vault.readToken(USER.id)).toBe('refresh-secret')
    expect(vault.storage()).toEqual({ ok: true, kind: 'file' })
  })

  it('writes nothing, and clears an older sign-in, when saving is off', async () => {
    seed({ 'profile.json': JSON.stringify({ v: 1, user: USER }), 'session.txt': 'refresh-old' })
    const vault = createVault(dir, fakeCipher().cipher, { persist: false })
    expect(await vault.save(USER, 'refresh-new')).toBe(false)
    expect(readdirSync(dir)).toEqual([])
    expect(vault.storage()).toEqual({ ok: false, reason: 'saving is off for this test run' })
    await expect(vault.readToken(USER.id)).rejects.toThrow(VaultUnreadable)
  })

  it('refuses a token that is missing, foreign, undecryptable or empty', async () => {
    const vault = createVault(dir, fakeCipher().cipher)
    await expect(vault.readToken(USER.id)).rejects.toThrow('the saved sign-in is missing')
    await vault.save(USER, 'refresh-1')
    await expect(vault.readToken('someone-else')).rejects.toThrow('could not be read')
    expect(readdirSync(dir)).toEqual(['profile.json'])
    writeFileSync(join(dir, 'session.bin'), 'plain')
    await expect(vault.readToken(USER.id)).rejects.toThrow('could not be decrypted')
    const empty = JSON.stringify({ v: 1, userId: USER.id, refreshToken: '' })
    writeFileSync(join(dir, 'session.bin'), fakeSeal(empty))
    await expect(vault.readToken(USER.id)).rejects.toThrow('is damaged')
  })

  it('writes nothing when the save is no longer current', async () => {
    const vault = createVault(dir, fakeCipher().cipher)
    expect(await vault.save(USER, 'refresh-1', () => false)).toBe(false)
    expect(existsSync(dir)).toBe(false)
  })

  it('reads the token before yielding, so the files can go before it answers', async () => {
    const vault = createVault(dir, fakeCipher().cipher)
    await vault.save(USER, 'refresh-1')
    const read = vault.readToken(USER.id)
    vault.clear()
    expect(readdirSync(dir)).toEqual([])
    expect(await read).toBe('refresh-1')
  })

  it('reads a missing or damaged profile as nobody', async () => {
    const vault = createVault(dir, fakeCipher().cipher)
    expect(vault.readProfile()).toBeNull()
    await vault.save(USER, 'refresh-1')
    for (const junk of ['{', '{"v":2,"user":{"id":"x"}}', '{"v":1,"user":{"id":""}}']) {
      writeFileSync(join(dir, 'profile.json'), junk)
      expect(vault.readProfile()).toBeNull()
    }
    writeFileSync(join(dir, 'profile.json'), JSON.stringify({ v: 1, user: { id: 'x', login: 7 } }))
    expect(vault.readProfile()).toBeNull()
    writeFileSync(join(dir, 'profile.json'), JSON.stringify({ v: 1, user: { id: 'x' } }))
    expect(vault.readProfile()).toEqual({ id: 'x', login: null, name: null, email: null })
  })

  it('still deletes the token when the profile will not go, and says so', async () => {
    const vault = createVault(dir, fakeCipher().cipher)
    await vault.save(USER, 'refresh-1')
    rmSync(join(dir, 'profile.json'))
    mkdirSync(join(dir, 'profile.json', 'held'), { recursive: true })
    expect(() => vault.clear()).toThrow(/^could not delete profile\.json \(\w+\)$/)
    expect(readdirSync(dir)).toEqual(['profile.json'])
  })

  it('clears both files, and clearing nothing is fine', async () => {
    const vault = createVault(dir, fakeCipher().cipher)
    vault.clear()
    await vault.save(USER, 'refresh-1')
    vault.clear()
    expect(readdirSync(dir)).toEqual([])
    expect(vault.readProfile()).toBeNull()
  })

  it('asks to keep the vault folder out of backups on each write', async () => {
    const excludeFromBackup = vi.fn()
    const vault = createVault(dir, fakeCipher().cipher, { excludeFromBackup })
    await vault.save(USER, 'refresh-1')
    expect(excludeFromBackup.mock.calls).toEqual([[dir], [dir]])
  })
})

describe('safeStorageCipher', () => {
  const api = (available: boolean, backend?: string): SafeStorageLike => ({
    isAsyncEncryptionAvailable: async () => available,
    getSelectedStorageBackend: backend ? () => backend : undefined,
    decryptStringAsync: async (data) => ({ result: data.toString(), shouldReEncrypt: false }),
  })

  it('trusts the macOS Keychain when Electron says it works', async () => {
    expect(await safeStorageCipher(api(true), 'darwin').storage()).toEqual({
      ok: true,
      kind: 'keychain',
    })
    expect((await safeStorageCipher(api(false), 'darwin').storage()).ok).toBe(false)
  })

  it("uses an honest file fallback instead of Linux's hard-coded-key encryption", async () => {
    for (const available of [true, false]) {
      expect(await safeStorageCipher(api(available, 'basic_text'), 'linux').storage()).toEqual({
        ok: true,
        kind: 'file',
      })
    }
    for (const backend of ['gnome_libsecret', 'kwallet', 'kwallet5', 'kwallet6']) {
      expect(await safeStorageCipher(api(true, backend), 'linux').storage()).toEqual({
        ok: true,
        kind: backend,
      })
      expect((await safeStorageCipher(api(false, backend), 'linux').storage()).ok).toBe(false)
    }
  })

  it('uses only the async API, so a Keychain prompt never blocks the main process', async () => {
    // A synchronous safeStorage call waits on macOS's Keychain prompt with the
    // main thread held: no window, no quit, for as long as the prompt is open.
    const calls: string[] = []
    const api = {
      isAsyncEncryptionAvailable: async () => (calls.push('available'), true),
      encryptStringAsync: async (text: string) => (calls.push('encrypt'), Buffer.from(text)),
      decryptStringAsync: async (data: Buffer) => (
        calls.push('decrypt'),
        { result: data.toString(), shouldReEncrypt: false }
      ),
      isEncryptionAvailable: () => (calls.push('sync available'), true),
      encryptString: (text: string) => (calls.push('sync encrypt'), Buffer.from(text)),
      decryptString: (data: Buffer) => (calls.push('sync decrypt'), data.toString()),
    }
    const cipher = safeStorageCipher(api as unknown as SafeStorageLike, 'darwin')
    expect(await cipher.storage()).toEqual({ ok: true, kind: 'keychain' })
    expect(await cipher.decrypt(Buffer.from('secret'))).toBe('secret')
    expect(calls).toEqual(['available', 'decrypt'])
    // Read-only: it has no way to seal anything.
    expect(Object.keys(cipher).sort()).toEqual(['decrypt', 'storage'])
  })

  it('reports no storage when the async encryptor fails to start', async () => {
    const failing: SafeStorageLike = {
      ...api(true, 'gnome_libsecret'),
      isAsyncEncryptionAvailable: () => Promise.reject(new Error('no encryptor')),
    }
    expect((await safeStorageCipher(failing, 'darwin').storage()).ok).toBe(false)
    expect((await safeStorageCipher(failing, 'linux').storage()).ok).toBe(false)
  })

  it('fails closed on a backend it cannot identify, never choosing the file', async () => {
    for (const available of [true, false]) {
      for (const backend of ['unknown', 'unrecognised', 'Basic_Text', '', undefined]) {
        expect(await safeStorageCipher(api(available, backend), 'linux').storage()).toEqual({
          ok: false,
          reason: 'the system keyring could not be identified',
        })
      }
    }
  })
})

// uid and mode bits are POSIX.
describe('file storage', () => {
  const token = () => randomBytes(32).toString('base64url')
  it('saves raw at 0600 in a 0700 dir and signs out by removing all files', async () => {
    mkdirSync(dir, { mode: 0o755 })
    const vault = createVault(dir, fakeCipher().cipher)
    const secret = token()
    expect(vault.savedMode()).toBeNull()
    expect(await vault.save(USER, secret)).toBe(true)
    expect(vault.savedMode()).toBe('file')
    expect(mode(dir)).toBe(0o700)
    expect(mode(join(dir, 'session.txt'))).toBe(0o600)
    expect(readFileSync(join(dir, 'session.txt'), 'utf8')).toBe(secret)
    expect(await vault.readToken(USER.id)).toBe(secret)
    vault.clear()
    expect(readdirSync(dir)).toEqual([])
  })
  it.each(['permissions', 'symlink', 'owner', 'directory', 'oversized', 'empty', 'foreign'])(
    'refuses and removes %s without disclosing contents',
    async (unsafe) => {
      const log = vi.fn()
      const owner = process.getuid?.()
      const vault = createVault(dir, fakeCipher().cipher, {
        log,
        uid: () => (unsafe === 'owner' ? (owner ?? 0) + 1 : owner),
      })
      const secret = token()
      await vault.save(USER, secret)
      const path = join(dir, 'session.txt')
      if (unsafe === 'permissions') chmodSync(path, 0o644)
      if (unsafe === 'symlink') {
        rmSync(path)
        writeFileSync(join(root, 'target'), secret, { mode: 0o600 })
        symlinkSync(join(root, 'target'), path)
      }
      if (unsafe === 'directory') {
        rmSync(path)
        mkdirSync(path)
      }
      if (unsafe === 'oversized') writeFileSync(path, randomBytes(4097))
      if (unsafe === 'empty') writeFileSync(path, '')
      await expect(vault.readToken(unsafe === 'foreign' ? 'foreign' : USER.id)).rejects.toThrow()
      expect(readdirSync(dir)).not.toContain('session.txt')
      expect(log).toHaveBeenCalledExactlyOnceWith('removed an unsafe or unreadable sign-in file')
      expect(JSON.stringify(log.mock.calls)).not.toContain(secret)
      if (unsafe === 'symlink') expect(readFileSync(join(root, 'target'), 'utf8')).toBe(secret)
    },
  )
  it('accepts exactly 4 KB but rejects one byte more on save, with no temp files', async () => {
    const vault = createVault(dir, fakeCipher().cipher)
    const boundary = randomBytes(2048).toString('hex')
    await vault.save(USER, boundary)
    expect(await vault.readToken(USER.id)).toBe(boundary)
    await expect(vault.save(USER, boundary + 'x')).rejects.toThrow(/too large/)
    expect(readdirSync(dir).sort()).toEqual(['profile.json', 'session.txt'])
  })
  it('removes the temp on rename failure', async () => {
    mkdirSync(join(dir, 'session.txt'), { recursive: true })
    const vault = createVault(dir, fakeCipher().cipher)
    await expect(vault.save(USER, token())).rejects.toThrow()
    expect(readdirSync(dir)).toEqual(['session.txt'])
  })
})

it('does not touch the keychain when the remembered credential file is absent', async () => {
  const { cipher } = fakeCipher()
  const storage = vi.spyOn(cipher, 'storage')
  const decrypt = vi.spyOn(cipher, 'decrypt')
  const vault = createVault(dir, cipher)
  await expect(vault.readToken(USER.id)).rejects.toThrow('the saved sign-in is missing')
  expect(storage).not.toHaveBeenCalled()
  expect(decrypt).not.toHaveBeenCalled()
})
