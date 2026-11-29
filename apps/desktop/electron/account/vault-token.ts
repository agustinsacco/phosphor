import { closeSync, constants, fstatSync, openSync, readFileSync, readSync, rmSync } from 'node:fs'
import type { AccountUser } from './gotrue'
import { avatarUrl } from './avatar'
import {
  clearVaultFiles,
  removeUnsafePlain,
  vaultFileExists,
  writeVaultFile,
  type VaultFileContext,
} from './vault-files'

/**
 * Credential decisions for the account vault. On every OS the refresh token
 * lives in `session.txt`, a file only the user can read; it is trusted only
 * after the checks in readOwnedDescriptor. Never logs a token.
 *
 * Older builds sealed it in `session.bin` with the OS keychain. That file is
 * decrypted once, moved to `session.txt` and removed; nothing is ever written
 * to the keychain. Ad-hoc signed macOS builds made the keychain ask again
 * after every update (a per-build partition), which is why it is gone.
 *
 * The keychain read is a promise and can sit behind a prompt for as long as
 * the person leaves it open. File reads and writes stay synchronous and happen
 * on one side of the await only, so a sign-out during the wait cannot
 * interleave with them.
 */

export type Storage =
  { readonly ok: true; readonly kind: string } | { readonly ok: false; readonly reason: string }

/** The OS keychain, read-only: it opens what an older build sealed, and never seals anything. */
export interface Cipher {
  storage(): Promise<Storage>
  decrypt(data: Buffer): Promise<string>
}

export class VaultUnreadable extends Error {
  override readonly name = 'VaultUnreadable'
}

export interface VaultContext extends VaultFileContext {
  readonly cipher: Cipher
  /** The process user, who must own a plain token; undefined refuses it. */
  readonly uid: () => number | undefined
  /** False keeps every sign-in in memory (e2e): nothing is saved and nothing is moved. */
  readonly persist: boolean
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const nullableText = (value: unknown): value is string | null =>
  value === null || typeof value === 'string'

export function readVaultProfile(context: VaultContext): AccountUser | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(context.paths.profile, 'utf8'))
  } catch {
    return null
  }
  const user = isRecord(parsed) && parsed.v === 1 ? parsed.user : null
  if (!isRecord(user) || typeof user.id !== 'string' || !user.id) return null
  const { login = null, name = null, email = null } = user
  if (!nullableText(login) || !nullableText(name) || !nullableText(email)) return null
  return {
    id: user.id,
    login,
    name,
    email,
    ...(avatarUrl(user.avatarUrl) ? { avatarUrl: avatarUrl(user.avatarUrl) ?? undefined } : {}),
  }
}

/** Never touches the keychain. The file wins when both exist: it is the newer copy. */
export function savedTokenMode(context: VaultContext): 'keyring' | 'file' | null {
  const { paths } = context
  return vaultFileExists(paths.plain) ? 'file' : vaultFileExists(paths.token) ? 'keyring' : null
}

/** The encrypted file's bytes, or null when it cannot be read (reported as undecryptable). */
function readSealed(context: VaultContext): Buffer | null {
  try {
    return readFileSync(context.paths.token)
  } catch {
    return null
  }
}

async function decryptToken(
  context: VaultContext,
  userId: string,
  sealed: Buffer | null,
): Promise<string> {
  let parsed: unknown
  try {
    if (sealed === null) throw new Error('unreadable')
    parsed = JSON.parse(await context.cipher.decrypt(sealed))
  } catch {
    throw new VaultUnreadable('the saved sign-in could not be decrypted')
  }
  if (!isRecord(parsed) || parsed.v !== 1 || parsed.userId !== userId)
    throw new VaultUnreadable('the saved sign-in belongs to someone else')
  if (typeof parsed.refreshToken !== 'string' || !parsed.refreshToken)
    throw new VaultUnreadable('the saved sign-in is damaged')
  return parsed.refreshToken
}

/** Checks and reads the open plain token; the path is never reopened after these checks. */
function readOwnedDescriptor(context: VaultContext, fd: number): string {
  const stat = fstatSync(fd)
  const owner = context.uid()
  if (
    !stat.isFile() ||
    owner === undefined ||
    stat.uid !== owner ||
    (stat.mode & 0o077) !== 0 ||
    stat.size > 4096
  )
    throw new VaultUnreadable('the saved sign-in file is unsafe')
  // One byte past the limit, so a file that grew after fstat is still caught.
  const buffer = Buffer.alloc(4097)
  let length = 0
  while (length < buffer.length) {
    const count = readSync(fd, buffer, length, buffer.length - length, null)
    if (count === 0) break
    length += count
  }
  const token = buffer.subarray(0, length).toString('utf8')
  if (!token || Buffer.byteLength(token) > 4096)
    throw new VaultUnreadable('the saved sign-in is damaged')
  return token
}

/** Any refusal removes the file, so a bad plain token is never offered twice. */
function readPlainToken(context: VaultContext, userId: string): string {
  let fd: number | undefined
  try {
    fd = openSync(
      context.paths.plain,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    )
    const token = readOwnedDescriptor(context, fd)
    if (readVaultProfile(context)?.id !== userId)
      throw new VaultUnreadable('the saved sign-in belongs to someone else')
    return token
  } catch {
    if (!removeUnsafePlain(context)) {
      context.log('could not remove an unsafe sign-in file')
      throw new VaultUnreadable('the unsafe sign-in file could not be removed')
    }
    context.log('removed an unsafe or unreadable sign-in file')
    throw new VaultUnreadable('the saved sign-in file could not be read')
  } finally {
    if (fd !== undefined) closeSync(fd)
  }
}

const tokenFits = (token: string): boolean => token.length > 0 && Buffer.byteLength(token) <= 4096

/**
 * Rejects with VaultUnreadable when the token is missing, foreign or unreadable.
 *
 * The token is read from disk before the first await, so a caller may delete
 * the vault right after calling: sign-out does exactly that, then revokes with
 * what this resolves to. Up front means the file's token, or an older build's
 * encrypted bytes (not yet decrypted). With both, the file wins and the
 * encrypted copy is removed without asking the keychain: a move that stopped
 * between its two steps leaves exactly that.
 */
export function readVaultToken(context: VaultContext, userId: string): Promise<string> {
  const { paths } = context
  let sealed: Buffer | null
  try {
    if (vaultFileExists(paths.plain)) {
      const token = readPlainToken(context, userId)
      rmSync(paths.token, { force: true })
      return Promise.resolve(token)
    }
    if (!vaultFileExists(paths.token)) throw new VaultUnreadable('the saved sign-in is missing')
    sealed = readSealed(context)
  } catch (error) {
    return Promise.reject(error)
  }
  return moveFromKeychain(context, userId, sealed)
}

/** Opens an older build's token, the one keychain request, and moves it to the file. */
async function moveFromKeychain(
  context: VaultContext,
  userId: string,
  sealed: Buffer | null,
): Promise<string> {
  const storage = await context.cipher.storage()
  if (!storage.ok) throw new VaultUnreadable(storage.reason)
  const token = await decryptToken(context, userId, sealed)
  moveToFile(context, userId, sealed, token)
  return token
}

/**
 * Only the file that was read is replaced: a sign-out during the prompt removed
 * it, and a save during the prompt wrote a newer token. The encrypted copy goes
 * only after the new file reads back. Any failure keeps it, so the next launch
 * asks once more instead of losing the sign-in.
 */
function moveToFile(context: VaultContext, userId: string, sealed: Buffer | null, token: string) {
  const { paths, log } = context
  if (!context.persist || sealed === null || vaultFileExists(paths.plain)) return
  if (!readSealed(context)?.equals(sealed)) return
  try {
    if (!tokenFits(token)) throw new VaultUnreadable('the saved sign-in is damaged')
    writeVaultFile(context, paths.plain, token)
    if (readPlainToken(context, userId) !== token) throw new VaultUnreadable('it did not read back')
    rmSync(paths.token, { force: true })
    log('moved the saved sign-in out of the keychain')
  } catch {
    log('could not move the saved sign-in out of the keychain')
  }
}

/**
 * False when saving is off or `current()` turned false: nothing is written then,
 * so a sign-out is never undone by a save that lands after it. The token is
 * written before the profile, and an older build's encrypted copy removed
 * between them.
 */
export async function saveVaultToken(
  context: VaultContext,
  user: AccountUser,
  refreshToken: string,
  current: () => boolean = () => true,
): Promise<boolean> {
  const { paths } = context
  if (!context.persist) {
    if (current()) clearVaultFiles(context)
    return false
  }
  if (!tokenFits(refreshToken)) throw new VaultUnreadable('the sign-in token is too large or empty')
  if (!current()) return false
  writeVaultFile(context, paths.plain, refreshToken)
  rmSync(paths.token, { force: true })
  writeVaultFile(context, paths.profile, JSON.stringify({ v: 1, user }))
  return true
}
