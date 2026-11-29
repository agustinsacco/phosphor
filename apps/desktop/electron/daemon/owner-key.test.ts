import { createPublicKey, verify } from 'node:crypto'
import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fakeCipher, fakeSeal } from '../account/__fixtures__/fakes'
import { OWNER_KEY_FILE, loadOwnerKey } from './owner-key'

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})
function folder() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'owner-key-')))
  roots.push(root)
  return join(root, 'daemon')
}
const publicKeyObject = (x: string) =>
  createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x }, format: 'jwk' })

const sealedRecord = async (dir: string) => {
  const { cipher } = fakeCipher({ ok: true, kind: 'keychain' })
  const made = await loadOwnerKey({ dir, cipher })
  if (!made.ok) throw new Error('expected a key')
  const path = join(dir, OWNER_KEY_FILE)
  const { privateKey, ...rest } = JSON.parse(readFileSync(path, 'utf8')) as Record<string, string>
  const older = { ...rest, sealed: fakeSeal(privateKey ?? '').toString('base64') }
  writeFileSync(path, JSON.stringify(older), { mode: 0o600 })
  return { path, older, publicKey: made.key.publicKey }
}

describe('loadOwnerKey', () => {
  it('creates an Ed25519 key once, in a private file, and signs with it', async () => {
    const dir = folder()
    const { cipher } = fakeCipher({ ok: true, kind: 'keychain' })
    const first = await loadOwnerKey({ dir, cipher })
    expect(first.ok && first.created).toBe(true)
    if (!first.ok) return
    expect(statSync(dir).mode & 0o777).toBe(0o700)
    expect(statSync(join(dir, OWNER_KEY_FILE)).mode & 0o777).toBe(0o600)
    const again = await loadOwnerKey({ dir, cipher })
    expect(again.ok && !again.created && again.key.publicKey).toBe(first.key.publicKey)
    if (!again.ok) return
    const bytes = new TextEncoder().encode('payload')
    const signature = again.key.sign(bytes)
    expect(signature).toHaveLength(64)
    expect(verify(null, bytes, publicKeyObject(first.key.publicKey), signature)).toBe(true)
  })
  it('creates a key without protected storage, and asks for it only to open a sealed record', async () => {
    for (const storage of [
      { ok: false, reason: 'no secure storage is available' },
      { ok: true, kind: 'file' },
    ] as const) {
      const dir = folder()
      expect(await loadOwnerKey({ dir, cipher: fakeCipher(storage).cipher })).toMatchObject({
        ok: true,
        created: true,
      })
      const sealedDir = folder()
      const { path, older } = await sealedRecord(sealedDir)
      const text = storage.ok ? 'no system keyring' : 'unavailable'
      expect(await loadOwnerKey({ dir: sealedDir, cipher: fakeCipher(storage).cipher })).toEqual({
        ok: false,
        reason: expect.stringContaining(text) as string,
      })
      expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual(older)
    }
  })
  it('never replaces a record it cannot decrypt or that does not match', async () => {
    const dir = folder()
    const { path, older } = await sealedRecord(dir)
    const { cipher } = fakeCipher({ ok: true, kind: 'keychain' })
    const foreign = { ...cipher, decrypt: () => Promise.reject(new Error('locked')) }
    expect(await loadOwnerKey({ dir, cipher: foreign })).toMatchObject({ ok: false })
    const other = await loadOwnerKey({ dir: folder(), cipher })
    if (!other.ok) throw new Error('expected a second key')
    const swapped = { ...older, publicKey: other.key.publicKey }
    writeFileSync(path, JSON.stringify(swapped), { mode: 0o600 })
    expect(await loadOwnerKey({ dir, cipher })).toEqual({
      ok: false,
      reason: expect.stringContaining('does not match') as string,
    })
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual(swapped)
    writeFileSync(path, '{', { mode: 0o600 })
    expect(await loadOwnerKey({ dir, cipher })).toMatchObject({ ok: false })
    expect(readFileSync(path, 'utf8')).toBe('{')
  })
  it('refuses a shared folder or record, and a record with no key at all', async () => {
    const dir = folder()
    const { cipher } = fakeCipher({ ok: true, kind: 'keychain' })
    await loadOwnerKey({ dir, cipher })
    const path = join(dir, OWNER_KEY_FILE)
    chmodSync(path, 0o644)
    expect(await loadOwnerKey({ dir, cipher })).toMatchObject({ ok: false })
    chmodSync(path, 0o600)
    chmodSync(dir, 0o755)
    expect(await loadOwnerKey({ dir, cipher })).toMatchObject({ ok: false })
    chmodSync(dir, 0o700)
    const { privateKey: _drop, ...keyless } = JSON.parse(readFileSync(path, 'utf8')) as Record<
      string,
      string
    >
    for (const bad of [keyless, { ...keyless, privateKey: '' }, { ...keyless, sealed: 7 }]) {
      writeFileSync(path, JSON.stringify(bad), { mode: 0o600 })
      expect(await loadOwnerKey({ dir, cipher })).toEqual({
        ok: false,
        reason: expect.stringContaining('invalid') as string,
      })
    }
  })
  it('keeps its folder out of backups', async () => {
    const dir = folder()
    const excludeFromBackup = vi.fn()
    const { cipher } = fakeCipher({ ok: true, kind: 'keychain' })
    await loadOwnerKey({ dir, cipher, excludeFromBackup })
    expect(excludeFromBackup.mock.calls).toEqual([[dir]])
  })
})
