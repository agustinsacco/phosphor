import {
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  randomUUID,
  sign,
  type KeyObject,
} from 'node:crypto'
import { lstatSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { isPublicKey, isUuid, normalizeLabel } from '@phosphor/shared/control-api'
import { errnoIs, isOwnerPrivate } from '@phosphor/session-runtime/fs-safety'
import { atomicRecord, readBounded } from '@phosphor/session-runtime/host-install/files'
import type { Cipher } from '../account/vault'

/**
 * Desktop's owner key for its own Phosphor service (reconcile D2-Q1): an
 * Ed25519 pair in `owner-key.json`, a file only the user can read in a folder
 * only the user can open. The service learns only the public half, through
 * `setup --local --owner-key`.
 *
 * Older builds kept the private half only as safeStorage ciphertext
 * (`sealed`). Such a record is decrypted once and the key added beside it, with
 * the same id and public key, so the service never pairs again and an older
 * build still opens the record. Nothing is ever sealed again: an ad-hoc signed
 * macOS build made the keychain ask after every update.
 */

export const OWNER_KEY_FILE = 'owner-key.json'
export const OWNER_KEY_LABEL = 'Phosphor Desktop'
const OWNER_KEY_MAX_BYTES = 8192

interface OwnerKeyFile {
  version: 1
  id: string
  label: string
  /** Raw Ed25519 public key, base64url (JWK `x`). */
  publicKey: string
  /** The PKCS#8 DER private key, base64. */
  privateKey?: string
  /** An older build's safeStorage ciphertext of the same base64 DER, itself base64. */
  sealed?: string
}

export interface OwnerKey {
  readonly id: string
  readonly label: string
  readonly publicKey: string
  /** Signs owner credential payload bytes; 64 bytes out. */
  sign(bytes: Uint8Array): Uint8Array
}

export type OwnerKeyResult =
  { ok: true; key: OwnerKey; created: boolean } | { ok: false; reason: string }

export interface OwnerKeyOptions {
  /** A Desktop-owned folder under userData; created 0700. */
  dir: string
  /** The OS keychain, read-only: only to open a record an older build sealed. */
  cipher: Cipher
  uid?: number
  excludeFromBackup?: (dir: string) => void
}

const refuse = (reason: string): OwnerKeyResult => ({ ok: false, reason })

const optionalText = (value: unknown): value is string | undefined =>
  value === undefined || (typeof value === 'string' && value.length > 0)

function parseKeyFile(text: string): OwnerKeyFile | null {
  let v: unknown
  try {
    v = JSON.parse(text)
  } catch {
    return null
  }
  if (typeof v !== 'object' || v === null) return null
  const r = v as Record<string, unknown>
  if (
    r.version !== 1 ||
    !isUuid(r.id) ||
    typeof r.label !== 'string' ||
    normalizeLabel(r.label) !== r.label ||
    !isPublicKey(r.publicKey) ||
    !optionalText(r.privateKey) ||
    !optionalText(r.sealed) ||
    (r.privateKey === undefined && r.sealed === undefined)
  )
    return null
  return {
    version: 1,
    id: r.id,
    label: r.label,
    publicKey: r.publicKey,
    ...(r.privateKey !== undefined ? { privateKey: r.privateKey } : {}),
    ...(r.sealed !== undefined ? { sealed: r.sealed } : {}),
  }
}

const publicHalf = (key: KeyObject): string | undefined =>
  createPublicKey(key).export({ format: 'jwk' }).x

function ownerKey(file: OwnerKeyFile, privateKey: KeyObject): OwnerKey {
  return {
    id: file.id,
    label: file.label,
    publicKey: file.publicKey,
    sign: (bytes) => new Uint8Array(sign(null, bytes, privateKey)),
  }
}

function privateFolder(dir: string, uid: number | undefined): boolean {
  try {
    mkdirSync(dir, { mode: 0o700 })
  } catch (error) {
    if (!errnoIs(error, 'EEXIST')) throw error
  }
  const info = lstatSync(dir)
  return info.isDirectory() && !info.isSymbolicLink() && isOwnerPrivate(info, uid)
}

/** The private key in base64 DER, or null when it is not the record's Ed25519 key. */
function matching(file: OwnerKeyFile, der: string): KeyObject | null {
  let privateKey: KeyObject
  try {
    privateKey = createPrivateKey({ key: Buffer.from(der, 'base64'), format: 'der', type: 'pkcs8' })
  } catch {
    return null
  }
  return privateKey.asymmetricKeyType === 'ed25519' && publicHalf(privateKey) === file.publicKey
    ? privateKey
    : null
}

const MISMATCH = 'The Phosphor service key does not match its record.'

/**
 * The one keychain request: decrypt an older build's record and add the key
 * to it. Only the record that was read is replaced, by one atomic rename, so
 * a crash leaves the old record or the new one. A refusal changes nothing.
 */
async function moveFromKeychain(
  path: string,
  text: string,
  file: OwnerKeyFile & { sealed: string },
  cipher: Cipher,
): Promise<OwnerKeyResult> {
  const storage = await cipher.storage()
  if (!storage.ok) return refuse(`Protected storage is unavailable: ${storage.reason}.`)
  // Linux without a keyring "encrypts" with a fixed key; an older build never sealed with it.
  if (storage.kind === 'file')
    return refuse('Protected storage is unavailable: no system keyring is running.')
  let der: string
  try {
    der = await cipher.decrypt(Buffer.from(file.sealed, 'base64'))
  } catch {
    return refuse('The Phosphor service key could not be read from protected storage.')
  }
  const privateKey = matching(file, der)
  if (!privateKey) return refuse(MISMATCH)
  try {
    if (readBounded(path, OWNER_KEY_MAX_BYTES) === text)
      atomicRecord(path, { ...file, privateKey: der }, 0o600)
  } catch {
    // The sealed record stays, so the next launch asks once more; this one has its key.
  }
  return { ok: true, key: ownerKey(file, privateKey), created: false }
}

function createKey(path: string): OwnerKeyResult {
  const { privateKey } = generateKeyPairSync('ed25519')
  const der = privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64')
  const publicKey = publicHalf(privateKey)
  if (!isPublicKey(publicKey)) return refuse('The Phosphor service key could not be created.')
  const file: OwnerKeyFile = {
    version: 1,
    id: randomUUID(),
    label: OWNER_KEY_LABEL,
    publicKey,
    privateKey: der,
  }
  atomicRecord(path, file, 0o600)
  return { ok: true, key: ownerKey(file, privateKey), created: true }
}

/**
 * Desktop's owner key, created on first use. An existing record is never
 * replaced by a new key: one that cannot be opened or does not match is a
 * refusal, so a keychain problem never silently re-pairs the service.
 */
export async function loadOwnerKey(options: OwnerKeyOptions): Promise<OwnerKeyResult> {
  try {
    return await loadOrCreate(options)
  } catch {
    return refuse('The Phosphor service key could not be prepared.')
  }
}

async function loadOrCreate(options: OwnerKeyOptions): Promise<OwnerKeyResult> {
  const { dir, cipher, uid = process.getuid?.(), excludeFromBackup } = options
  if (!privateFolder(dir, uid)) return refuse('The Phosphor service key folder is not private.')
  excludeFromBackup?.(dir)
  const path = join(dir, OWNER_KEY_FILE)
  let text: string
  try {
    const info = lstatSync(path)
    if (!info.isFile() || !isOwnerPrivate(info, uid))
      return refuse('The Phosphor service key record is not private.')
    text = readBounded(path, OWNER_KEY_MAX_BYTES)
  } catch (error) {
    if (errnoIs(error, 'ENOENT')) return createKey(path)
    return refuse('The Phosphor service key record could not be read.')
  }
  const file = parseKeyFile(text)
  if (!file) return refuse('The Phosphor service key record is invalid.')
  if (file.privateKey === undefined)
    return moveFromKeychain(path, text, { ...file, sealed: file.sealed ?? '' }, cipher)
  const privateKey = matching(file, file.privateKey)
  if (!privateKey) return refuse(MISMATCH)
  return { ok: true, key: ownerKey(file, privateKey), created: false }
}
