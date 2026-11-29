import type { AccountUser } from './gotrue'
import { clearVaultFiles, vaultPaths } from './vault-files'
import {
  readVaultProfile,
  readVaultToken,
  savedTokenMode,
  saveVaultToken,
  type Cipher,
  type Storage,
  type VaultContext,
} from './vault-token'

export { VaultUnreadable, type Cipher, type Storage } from './vault-token'

/**
 * Where a remembered sign-in lives: the refresh token in a file only the user
 * can read, on every OS, beside a plain profile that lets startup say who is
 * signed in. The OS keychain is only read, once, to move a token an older
 * build sealed. Nothing here ever reaches electron-store, a log or the renderer.
 */

export interface Vault {
  /** Whether a sign-in can be saved; synchronous, so the view never waits. */
  storage(): Storage
  /** Never touches the keychain. 'keyring' is an older build's token, not moved yet. */
  savedMode(): 'keyring' | 'file' | null
  readProfile(): AccountUser | null
  /**
   * Rejects with VaultUnreadable when the token is missing, foreign or
   * unreadable. Reads the files before it first yields, so the caller may
   * clear the vault straight after calling.
   */
  readToken(userId: string): Promise<string>
  /** False when saving is off or `current()` is false: nothing is written then. */
  save(user: AccountUser, refreshToken: string, current?: () => boolean): Promise<boolean>
  /** Throws, after trying every file, when any could not be deleted. */
  clear(): void
}

/** Electron's safeStorage, structurally, so this file never imports electron. Read-only. */
export interface SafeStorageLike {
  isAsyncEncryptionAvailable(): Promise<boolean>
  getSelectedStorageBackend?(): string
  decryptStringAsync(data: Buffer): Promise<{ result: string; shouldReEncrypt: boolean }>
}

/**
 * Reads what an older build sealed; it has no way to seal anything. On Linux,
 * safeStorage "encrypts" with a hard-coded key when no keyring is running
 * (backend basic_text), so availability alone is not enough there.
 *
 * Only the async API: it never blocks the main process, even while macOS
 * shows a Keychain prompt, and it reads tokens the sync API wrote. Electron 46
 * removes the sync API. `shouldReEncrypt` is ignored: the secret moves to a file.
 */
export function safeStorageCipher(api: SafeStorageLike, platform: NodeJS.Platform): Cipher {
  const available = (): Promise<boolean> => api.isAsyncEncryptionAvailable().catch(() => false)
  return {
    async storage() {
      if (platform !== 'linux') {
        if (!(await available())) return { ok: false, reason: 'no secure storage is available' }
        return { ok: true, kind: 'keychain' }
      }
      const backend = api.getSelectedStorageBackend?.() ?? 'unknown'
      // Only Chromium's own "no keyring" answer allows the file. Anything unrecognised fails closed.
      if (backend === 'basic_text') return { ok: true, kind: 'file' }
      const keyring = ['gnome_libsecret', 'kwallet', 'kwallet5', 'kwallet6'].includes(backend)
      if (!keyring) return { ok: false, reason: 'the system keyring could not be identified' }
      if (!(await available())) return { ok: false, reason: 'the system keyring is unavailable' }
      return { ok: true, kind: backend }
    },
    decrypt: async (data) => (await api.decryptStringAsync(data)).result,
  }
}

export interface VaultOptions {
  log?: (message: string) => void
  uid?: () => number | undefined
  /** False keeps every sign-in in memory: e2e, so a run never leaves a token behind. */
  persist?: boolean
  /** Keeps the vault folder out of backups (`fs/backup-exclusion.ts`). */
  excludeFromBackup?: (dir: string) => void
}

/** Builds the vault's context and binds the file and token operations to it. */
export function createVault(dir: string, keychain: Cipher, options: VaultOptions = {}): Vault {
  const {
    log = () => {},
    uid = () => process.getuid?.(),
    persist = true,
    excludeFromBackup = () => {},
  } = options
  const storage: Storage = persist
    ? { ok: true, kind: 'file' }
    : { ok: false, reason: 'saving is off for this test run' }
  const context: VaultContext = {
    paths: vaultPaths(dir),
    cipher: keychain,
    log,
    uid,
    persist,
    excludeFromBackup,
  }
  return {
    storage: () => storage,
    savedMode: () => savedTokenMode(context),
    readProfile: () => readVaultProfile(context),
    readToken: (userId) => readVaultToken(context, userId),
    save: (user, refreshToken, current) => saveVaultToken(context, user, refreshToken, current),
    clear: () => clearVaultFiles(context),
  }
}
