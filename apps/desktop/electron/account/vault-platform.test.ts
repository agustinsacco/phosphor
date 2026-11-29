import { randomBytes } from 'node:crypto'
import { fstatSync, lstatSync, readFileSync, readSync, rmSync, writeFileSync } from 'node:fs'
import type * as FileSystem from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { createVault, safeStorageCipher } from './vault'
import { fakeCipher, USER } from './__fixtures__/fakes'

// These boundary tests use no filesystem.
vi.mock('node:fs', async (original) => ({
  ...(await original<typeof FileSystem>()),
  chmodSync: vi.fn(),
  mkdirSync: vi.fn(),
  renameSync: vi.fn(),
  rmSync: vi.fn(),
  writeFileSync: vi.fn(),
  openSync: vi.fn(() => 1),
  closeSync: vi.fn(),
  readFileSync: vi.fn(),
  lstatSync: vi.fn(),
  fstatSync: vi.fn(),
  readSync: vi.fn(),
}))

function descriptor(regular: boolean) {
  return {
    mode: regular ? 0o100600 : 0o040600,
    uid: 0,
    size: 1,
    dev: 0,
    ino: 0,
    nlink: 1,
    gid: 0,
    rdev: 0,
    blksize: 0,
    blocks: 0,
    atimeMs: 0,
    mtimeMs: 0,
    ctimeMs: 0,
    birthtimeMs: 0,
    atime: new Date(0),
    mtime: new Date(0),
    ctime: new Date(0),
    birthtime: new Date(0),
    isFile: () => regular,
    isDirectory: () => !regular,
    isBlockDevice: () => false,
    isCharacterDevice: () => false,
    isSymbolicLink: () => false,
    isFIFO: () => false,
    isSocket: () => false,
  }
}

describe('platform storage boundary', () => {
  it('saves one plain file on every platform and backend, never calling safeStorage', async () => {
    const token = randomBytes(32).toString('base64url')
    for (const platform of ['darwin', 'linux', 'freebsd'] as const) {
      for (const backend of ['basic_text', 'gnome_libsecret', 'unknown']) {
        vi.mocked(writeFileSync).mockClear()
        const calls: string[] = []
        const api = {
          isAsyncEncryptionAvailable: async () => (calls.push('available'), true),
          getSelectedStorageBackend: () => (calls.push('backend'), backend),
          decryptStringAsync: async (data: Buffer) => (
            calls.push('decrypt'),
            { result: data.toString(), shouldReEncrypt: false }
          ),
          encryptStringAsync: async (text: string) => (calls.push('encrypt'), Buffer.from(text)),
        }
        const vault = createVault('unused', safeStorageCipher(api, platform))
        expect(await vault.save(USER, token)).toBe(true)
        const paths = vi.mocked(writeFileSync).mock.calls.map(([path]) => String(path))
        expect(paths.map((path) => path.replace(/\.[0-9a-f]{12}\.tmp$/, ''))).toEqual([
          'unused/session.txt',
          'unused/profile.json',
        ])
        expect(calls).toEqual([])
      }
    }
  })
  it('removes an encrypted token on save, whatever the platform, without reading it', async () => {
    vi.mocked(rmSync).mockClear()
    vi.mocked(readFileSync).mockClear()
    const { cipher, state } = fakeCipher()
    expect(await createVault('unused', cipher).save(USER, 'refresh-1')).toBe(true)
    const removed = vi.mocked(rmSync).mock.calls.map(([path]) => String(path))
    expect(removed).toContain('unused/session.bin')
    expect(readFileSync).not.toHaveBeenCalled()
    expect(state.decrypts).toBe(0)
  })
  it('refuses missing uid and non-regular descriptors before reading any content', async () => {
    for (const missingUid of [false, true]) {
      const stat = descriptor(missingUid)
      vi.mocked(lstatSync).mockImplementation((path) => {
        if (String(path).endsWith('session.bin')) throw new Error('missing')
        return stat
      })
      vi.mocked(fstatSync).mockReturnValue(stat)
      vi.mocked(readSync).mockClear()
      const vault = createVault('unused', fakeCipher().cipher, {
        uid: () => (missingUid ? undefined : 0),
      })
      await expect(vault.readToken(USER.id)).rejects.toThrow(/could not be read/)
      expect(readSync).not.toHaveBeenCalled()
    }
  })
})
