import { isUuid } from '@phosphor/shared/control-api'

/**
 * The one remembered secret: Supabase's refresh token, plus the ids it belongs
 * to. Held by `expo-secure-store` (iOS Keychain, this device only, readable
 * while unlocked; Android Keystore-encrypted). Access tokens stay in memory.
 */
export interface SecureKeyValue {
  getItem(key: string): Promise<string | null>
  setItem(key: string, value: string): Promise<void>
  deleteItem(key: string): Promise<void>
}

export interface RememberedSession {
  readonly refreshToken: string
  readonly userId: string
  readonly sessionId: string
  /** This install's Control client for this user, once registered. */
  readonly clientId: string | null
}

export const VAULT_KEY = 'phosphor.account.v1'

function parseRemembered(raw: string | null): RememberedSession | null {
  if (raw === null || raw.length > 4096) return null
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return null
  }
  if (typeof value !== 'object' || value === null) return null
  const record = value as Record<string, unknown>
  const { refreshToken, userId, sessionId, clientId } = record
  if (
    record.v !== 1 ||
    typeof refreshToken !== 'string' ||
    refreshToken.length === 0 ||
    refreshToken.length > 1024 ||
    !isUuid(userId) ||
    !isUuid(sessionId) ||
    (clientId !== null && !isUuid(clientId))
  )
    return null
  return { refreshToken, userId, sessionId, clientId }
}

export interface SessionVault {
  load(): Promise<RememberedSession | null>
  /** Rotation writes the new token before the old one is dropped from memory. */
  save(session: RememberedSession): Promise<void>
  clear(): Promise<void>
}

export function createSessionVault(store: SecureKeyValue): SessionVault {
  return {
    async load() {
      const remembered = parseRemembered(await store.getItem(VAULT_KEY))
      // A corrupt or foreign entry is not a session; remove it rather than retry it forever.
      if (!remembered) await store.deleteItem(VAULT_KEY)
      return remembered
    },
    async save(session) {
      await store.setItem(VAULT_KEY, JSON.stringify({ v: 1, ...session }))
    },
    async clear() {
      await store.deleteItem(VAULT_KEY)
    },
  }
}
