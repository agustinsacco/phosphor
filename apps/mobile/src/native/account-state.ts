import { AuthRefused, type AccountUser, type AuthSession, type GoTrue } from './gotrue'
import type { RandomSource } from './identity-crypto'
import type { RememberedSession, SessionVault } from './session-vault'
import type { AuthSessionResult } from './sign-in'

export type NativeAccountState =
  | { status: 'restoring' }
  | { status: 'signed-out'; message?: string }
  | { status: 'signing-in' }
  | {
      status: 'signed-in'
      user: AccountUser
      sessionId: string
      /** False when secure storage refused: the session ends with the process. */
      remembered: boolean
    }

export type AccessToken =
  { ok: true; token: string } | { ok: false; reason: 'signed-out' | 'offline' }

export interface NativeAccountPorts {
  auth: GoTrue
  vault: SessionVault
  random: RandomSource
  openAuthSession(url: string, redirectUrl: string): Promise<AuthSessionResult>
  dismissAuthSession?(): void
  /** Best-effort Control cleanup at sign-out, while the access token still works. */
  revokeClient?(accessToken: string, clientId: string): Promise<void>
  now(): number
}

/** Refresh this long before expiry, so a token never expires mid-request. */
export const REFRESH_EARLY_MS = 60_000
export const ENDED = 'Your session ended. Sign in again.'

export interface Held {
  refreshToken: string
  userId: string
  sessionId: string
  clientId: string | null
  user: AccountUser
  access: { token: string; expiresAt: number } | null
}

/**
 * The account's mutable state. `generation` moves on every sign-in, cancel and
 * sign-out; work started under an older generation drops its result.
 */
export interface AccountRuntime {
  ports: NativeAccountPorts
  state: NativeAccountState
  held: Held | null
  generation: number
  refreshing: Promise<AccessToken> | null
  signing: Promise<NativeAccountState> | null
  /** Keychain writes run one at a time, in order, so a sign-out clear lands last. */
  writes: Promise<unknown>
  listeners: Set<() => void>
}

export function setState(rt: AccountRuntime, next: NativeAccountState): NativeAccountState {
  rt.state = next
  for (const listener of [...rt.listeners]) listener()
  return next
}

export function signedIn(rt: AccountRuntime, remembered: boolean): NativeAccountState {
  if (!rt.held) return setState(rt, { status: 'signed-out' })
  const { user, sessionId } = rt.held
  return setState(rt, { status: 'signed-in', user, sessionId, remembered })
}

function queue<T>(rt: AccountRuntime, work: () => Promise<T>): Promise<T> {
  const run = rt.writes.then(work)
  rt.writes = run.catch(() => undefined)
  return run
}

export function clearVault(rt: AccountRuntime): Promise<void> {
  return queue(rt, () => rt.ports.vault.clear()).catch(() => undefined)
}

const record = (h: Held): RememberedSession => ({
  refreshToken: h.refreshToken,
  userId: h.userId,
  sessionId: h.sessionId,
  clientId: h.clientId,
})

/** Saves the latest session for generation `gen`; false if storage refused or it moved on. */
export function persist(rt: AccountRuntime, gen: number): Promise<boolean> {
  return queue(rt, async () => {
    if (gen !== rt.generation || !rt.held) return false
    await rt.ports.vault.save(record(rt.held))
    return true
  }).catch(() => false)
}

export async function endLocally(rt: AccountRuntime, message?: string): Promise<void> {
  rt.generation++
  rt.held = null
  rt.refreshing = null
  setState(rt, { status: 'signed-out', ...(message ? { message } : {}) })
  await clearVault(rt)
}

export function adopt(fresh: AuthSession, clientId: string | null): Held {
  return {
    refreshToken: fresh.refreshToken,
    userId: fresh.user.id,
    sessionId: fresh.sessionId,
    clientId,
    user: fresh.user,
    access: { token: fresh.accessToken, expiresAt: fresh.expiresAt },
  }
}

const SIGNED_OUT: AccessToken = { ok: false, reason: 'signed-out' }

/** One refresh at a time; the rotated token is saved before the old one is dropped. */
async function refresh(rt: AccountRuntime, gen: number, current: Held): Promise<AccessToken> {
  let fresh: AuthSession
  try {
    fresh = await rt.ports.auth.refresh(current.refreshToken)
  } catch (error) {
    if (gen !== rt.generation) return SIGNED_OUT
    if (!(error instanceof AuthRefused)) return { ok: false, reason: 'offline' }
    await endLocally(rt, ENDED)
    return SIGNED_OUT
  }
  if (gen !== rt.generation) return SIGNED_OUT
  if (fresh.user.id !== current.userId) {
    await endLocally(rt, ENDED)
    return SIGNED_OUT
  }
  const next = adopt(fresh, rt.held?.clientId ?? current.clientId)
  const changed =
    next.sessionId !== current.sessionId ||
    next.user.login !== current.user.login ||
    next.user.name !== current.user.name
  rt.held = next
  const remembered = await persist(rt, gen)
  if (gen !== rt.generation) return SIGNED_OUT
  // The stored token was just rotated out; never leave a dead one behind.
  if (!remembered) await clearVault(rt)
  const wasRemembered = rt.state.status === 'signed-in' && rt.state.remembered
  if (changed || remembered !== wasRemembered || rt.state.status !== 'signed-in')
    signedIn(rt, remembered)
  return { ok: true, token: fresh.accessToken }
}

export function accessToken(rt: AccountRuntime, force = false): Promise<AccessToken> {
  const current = rt.held
  if (!current || rt.state.status !== 'signed-in') return Promise.resolve(SIGNED_OUT)
  const access = current.access
  if (!force && access && access.expiresAt - rt.ports.now() > REFRESH_EARLY_MS)
    return Promise.resolve({ ok: true, token: access.token })
  if (rt.refreshing) return rt.refreshing
  const run = refresh(rt, rt.generation, current).finally(() => {
    if (rt.refreshing === run) rt.refreshing = null
  })
  rt.refreshing = run
  return run
}
