import { generateKeyPairSync } from 'node:crypto'
import {
  mkdirSync,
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
import { deferred, fakeCipher, fakeSeal } from '../account/__fixtures__/fakes'
import { OWNER_KEY_FILE, loadOwnerKey } from './owner-key'

/**
 * The owner key's private half lives in its owner-only record on every OS. A
 * record an older build sealed with the OS keychain is opened once and the key
 * added beside the sealed copy, so the id and public key, and the pairing, stay.
 */

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})
function folder() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'owner-key-file-')))
  roots.push(root)
  return join(root, 'daemon')
}
const ID = '7d3f6c1a-0000-4000-8000-000000000001'

/** A record as an older build wrote it: only the keychain-sealed private key. */
function legacyRecord(dir: string) {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const der = privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64')
  const record = {
    version: 1,
    id: ID,
    label: 'Phosphor Desktop',
    publicKey: publicKey.export({ format: 'jwk' }).x,
    sealed: fakeSeal(der).toString('base64'),
  }
  mkdirSync(dir, { mode: 0o700 })
  writeFileSync(join(dir, OWNER_KEY_FILE), JSON.stringify(record), { mode: 0o600 })
  return { record, der }
}
const read = (dir: string) =>
  JSON.parse(readFileSync(join(dir, OWNER_KEY_FILE), 'utf8')) as Record<string, unknown>

function spied() {
  const fake = fakeCipher({ ok: true, kind: 'keychain' })
  return {
    ...fake,
    storage: vi.spyOn(fake.cipher, 'storage'),
    decrypt: vi.spyOn(fake.cipher, 'decrypt'),
  }
}

describe('owner key in its own file', () => {
  it('creates and reopens a key without asking the keychain anything', async () => {
    const dir = folder()
    const { cipher, storage, decrypt } = spied()
    const first = await loadOwnerKey({ dir, cipher })
    expect(first.ok && first.created).toBe(true)
    expect(statSync(join(dir, OWNER_KEY_FILE)).mode & 0o777).toBe(0o600)
    expect(Object.keys(read(dir)).sort()).toEqual(
      ['id', 'label', 'privateKey', 'publicKey', 'version'].sort(),
    )
    const again = await loadOwnerKey({ dir, cipher })
    expect(again.ok && !again.created && again.key.publicKey).toBe(first.ok && first.key.publicKey)
    expect(storage).not.toHaveBeenCalled()
    expect(decrypt).not.toHaveBeenCalled()
  })

  it('moves a sealed key once, keeping its id, public key and sealed copy', async () => {
    const dir = folder()
    const { record, der } = legacyRecord(dir)
    const { cipher, state } = spied()
    const moved = await loadOwnerKey({ dir, cipher })
    expect(moved).toMatchObject({
      ok: true,
      created: false,
      key: { id: ID, publicKey: record.publicKey },
    })
    expect(read(dir)).toEqual({ ...record, privateKey: der })
    expect(statSync(join(dir, OWNER_KEY_FILE)).mode & 0o777).toBe(0o600)
    expect(await loadOwnerKey({ dir, cipher })).toMatchObject({ ok: true, key: { id: ID } })
    expect(state.decrypts).toBe(1)
  })

  it('changes nothing when the keychain refuses, so Retry can still move it', async () => {
    const dir = folder()
    legacyRecord(dir)
    const before = readFileSync(join(dir, OWNER_KEY_FILE), 'utf8')
    const { cipher } = spied()
    const denied = { ...cipher, decrypt: () => Promise.reject(new Error('denied')) }
    expect(await loadOwnerKey({ dir, cipher: denied })).toMatchObject({ ok: false })
    expect(readFileSync(join(dir, OWNER_KEY_FILE), 'utf8')).toBe(before)
  })

  it('refuses a plain key that does not match its public key, changing nothing', async () => {
    const dir = folder()
    const { record } = legacyRecord(dir)
    const other = generateKeyPairSync('ed25519').privateKey
    const wrong = {
      ...record,
      privateKey: other.export({ format: 'der', type: 'pkcs8' }).toString('base64'),
    }
    writeFileSync(join(dir, OWNER_KEY_FILE), JSON.stringify(wrong), { mode: 0o600 })
    const { cipher, decrypt } = spied()
    expect(await loadOwnerKey({ dir, cipher })).toEqual({
      ok: false,
      reason: expect.stringContaining('does not match') as string,
    })
    expect(read(dir)).toEqual(wrong)
    expect(decrypt).not.toHaveBeenCalled()
  })

  it('leaves a record that changed while the keychain was asked', async () => {
    const dir = folder()
    const { record } = legacyRecord(dir)
    const { cipher, state } = spied()
    const prompt = deferred<void>()
    state.gate = prompt.promise
    const loading = loadOwnerKey({ dir, cipher })
    await new Promise((resolve) => setImmediate(resolve))
    const changed = { ...record, label: 'Changed' }
    writeFileSync(join(dir, OWNER_KEY_FILE), JSON.stringify(changed), { mode: 0o600 })
    prompt.resolve()
    expect(await loading).toMatchObject({ ok: true })
    expect(read(dir)).toEqual(changed)
  })
})
