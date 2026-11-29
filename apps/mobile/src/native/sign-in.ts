import { createAuthTransaction, parseAuthCallback } from './auth-callback'
import { AuthRefused, type AuthSession, type GoTrue } from './gotrue'
import type { RandomSource } from './identity-crypto'

/**
 * GitHub through Supabase PKCE in the system browser: ASWebAuthenticationSession
 * on iOS, a Custom Tab on Android (`expo-web-browser`). Never an embedded
 * WebView, which could read the credentials page.
 */
export type AuthSessionResult = { type: 'success'; url: string } | { type: string; url?: undefined }

export interface SignInPorts {
  auth: GoTrue
  random: RandomSource
  openAuthSession(url: string, redirectUrl: string): Promise<AuthSessionResult>
}

export type SignInOutcome =
  | { kind: 'session'; session: AuthSession }
  /** The person closed the browser: no message. */
  | { kind: 'cancelled' }
  | { kind: 'failed'; message: string }

/**
 * One transaction from browser to session. `live()` is false once the caller
 * cancelled or signed out; a session exchanged after that is handed back as
 * `stale` so the caller can revoke it.
 */
export async function runSignIn(
  ports: SignInPorts,
  live: () => boolean,
): Promise<SignInOutcome | { kind: 'stale'; session: AuthSession | null }> {
  const transaction = createAuthTransaction(ports.random)
  const url = ports.auth.authorizeUrl(transaction.redirectUrl, transaction.challenge)
  let result: AuthSessionResult
  try {
    result = await ports.openAuthSession(url, transaction.redirectUrl)
  } catch {
    return live()
      ? { kind: 'failed', message: 'The browser could not open for sign-in.' }
      : { kind: 'stale', session: null }
  }
  if (!live()) return { kind: 'stale', session: null }
  if (result.type === 'locked')
    return { kind: 'failed', message: 'Another sign-in is already open.' }
  if (result.type !== 'success' || typeof result.url !== 'string') return { kind: 'cancelled' }
  const callback = parseAuthCallback(result.url, transaction)
  if (callback.kind === 'invalid')
    return { kind: 'failed', message: 'The sign-in reply did not match this sign-in. Try again.' }
  if (callback.kind === 'denied')
    return { kind: 'failed', message: `GitHub sign-in did not finish: ${callback.reason}` }
  try {
    // Not abortable: Supabase may already have issued the session, and only a
    // finished exchange can be revoked.
    const session = await ports.auth.exchange(callback.code, transaction.verifier)
    return live() ? { kind: 'session', session } : { kind: 'stale', session }
  } catch (error) {
    if (!live()) return { kind: 'stale', session: null }
    return {
      kind: 'failed',
      message:
        error instanceof AuthRefused
          ? 'Sign-in expired before it finished. Try again.'
          : 'Sign-in could not reach Phosphor. Check the connection and try again.',
    }
  }
}
