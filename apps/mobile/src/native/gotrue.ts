import { decodeBase64url } from '@phosphor/shared/host-grant'
import { isUuid } from '@phosphor/shared/control-api'
import { HttpUnavailable, requestJson, type NativeFetch } from './http'

/**
 * The four Supabase Auth (GoTrue) calls the phone's sign-in needs, like
 * Desktop's `account/gotrue.ts` but without Node: no SDK, no storage, no timers.
 * Only the named fields survive; provider tokens are dropped on arrival.
 */

export interface SupabaseTarget {
  readonly url: string
  readonly key: string
}
export interface AccountUser {
  readonly id: string
  readonly login: string | null
  readonly name: string | null
}
export interface AuthSession {
  readonly accessToken: string
  readonly refreshToken: string
  /** Local clock, ms, from expires_in so device clock skew cannot matter. */
  readonly expiresAt: number
  /** Supabase session id (`session_id` claim): what Host grants are bound to as `sid`. */
  readonly sessionId: string
  readonly user: AccountUser
}

/** Supabase answered and said no: the code or refresh token is not good. */
export class AuthRefused extends Error {
  override readonly name = 'AuthRefused'
  constructor(
    readonly status: number,
    readonly code: string | null,
  ) {
    super(`Supabase refused (${status}${code ? `, ${code}` : ''})`)
  }
}
/** Supabase could not be asked or answered with nothing usable: try later. */
export class AuthUnavailable extends Error {
  override readonly name = 'AuthUnavailable'
}

export interface GoTrue {
  authorizeUrl(redirectTo: string, challenge: string): string
  exchange(code: string, verifier: string): Promise<AuthSession>
  refresh(refreshToken: string): Promise<AuthSession>
  revoke(accessToken: string): Promise<void>
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const text = (value: unknown, max = 4096): string | null =>
  typeof value === 'string' && value.length > 0 && value.length <= max ? value : null

/**
 * `sub` and `session_id` from our own access token. Not a verification (Control
 * verifies it); it binds grants to the session the token names. Bytes are read
 * as Latin-1: non-ASCII metadata may garble, but the ASCII claims we read cannot.
 */
export function accessTokenClaims(token: string): { sub: string; sessionId: string } | null {
  const parts = token.split('.')
  if (parts.length !== 3 || token.length > 4096) return null
  const bytes = decodeBase64url(parts[1] ?? '')
  if (!bytes) return null
  let payload: unknown
  try {
    let latin1 = ''
    for (const byte of bytes) latin1 += String.fromCharCode(byte)
    payload = JSON.parse(latin1)
  } catch {
    return null
  }
  if (!isRecord(payload) || !isUuid(payload.sub) || !isUuid(payload.session_id)) return null
  return { sub: payload.sub, sessionId: payload.session_id }
}

function parseSession(body: unknown, now: number): AuthSession {
  const record = isRecord(body) ? body : {}
  const accessToken = text(record.access_token)
  const refreshToken = text(record.refresh_token, 1024)
  const expiresIn = record.expires_in
  const user = isRecord(record.user) ? record.user : {}
  const meta = isRecord(user.user_metadata) ? user.user_metadata : {}
  const claims = accessToken ? accessTokenClaims(accessToken) : null
  if (
    !accessToken ||
    !refreshToken ||
    typeof expiresIn !== 'number' ||
    !Number.isFinite(expiresIn) ||
    expiresIn <= 0 ||
    !claims ||
    claims.sub !== user.id
  ) {
    throw new AuthUnavailable('Supabase sent an incomplete session')
  }
  return {
    accessToken,
    refreshToken,
    expiresAt: now + Math.min(expiresIn, 86_400) * 1000,
    sessionId: claims.sessionId,
    user: {
      id: claims.sub,
      login: text(meta.user_name, 100) ?? text(meta.preferred_username, 100),
      name: text(meta.full_name, 200) ?? text(meta.name, 200),
    },
  }
}

export function createGoTrue(
  target: SupabaseTarget,
  fetchImpl: NativeFetch,
  now: () => number = Date.now,
): GoTrue {
  async function post(path: string, body?: unknown, bearer?: string): Promise<unknown> {
    const headers: Record<string, string> = { apikey: target.key }
    if (bearer) headers.authorization = `Bearer ${bearer}`
    let response
    try {
      response = await requestJson(fetchImpl, target.url, path, { method: 'POST', headers, body })
    } catch (error) {
      if (error instanceof HttpUnavailable) throw new AuthUnavailable(error.message)
      throw error
    }
    const { status, value } = response
    if (status >= 200 && status < 300) return value
    if (status === 429 || status >= 500) throw new AuthUnavailable(`Supabase answered ${status}`)
    const record = isRecord(value) ? value : {}
    throw new AuthRefused(status, text(record.error_code, 80) ?? text(record.error, 80))
  }
  return {
    authorizeUrl(redirectTo, challenge) {
      const query = [
        ['provider', 'github'],
        ['redirect_to', redirectTo],
        ['code_challenge', challenge],
        ['code_challenge_method', 's256'],
      ]
        .map(([key, value]) => `${key}=${encodeURIComponent(value ?? '')}`)
        .join('&')
      return `${target.url}/auth/v1/authorize?${query}`
    },
    async exchange(code, verifier) {
      const body = { auth_code: code, code_verifier: verifier }
      return parseSession(await post('/auth/v1/token?grant_type=pkce', body), now())
    },
    async refresh(refreshToken) {
      const body = { refresh_token: refreshToken }
      return parseSession(await post('/auth/v1/token?grant_type=refresh_token', body), now())
    },
    async revoke(accessToken) {
      await post('/auth/v1/logout?scope=local', undefined, accessToken)
    },
  }
}
