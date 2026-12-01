import { sha256 } from '@noble/hashes/sha2.js'
import { encodeBase64url } from '@phosphor/shared/host-grant'
import { AUTH_CALLBACK } from './config'
import { randomBytes, type RandomSource } from './identity-crypto'

/**
 * One sign-in transaction: an RFC 7636 S256 pair and a state bound into the
 * redirect URL itself (Supabase does not echo arbitrary OAuth state, so the
 * state rides in `redirect_to`'s query like the web app's callback). The
 * transaction lives in memory only; it never reaches storage.
 */
export interface AuthTransaction {
  readonly verifier: string
  readonly challenge: string
  readonly state: string
  readonly redirectUrl: string
}

const ascii = (text: string) => Uint8Array.from(text, (char) => char.charCodeAt(0))

export function createAuthTransaction(random: RandomSource): AuthTransaction {
  const verifier = encodeBase64url(randomBytes(random, 32))
  const state = encodeBase64url(randomBytes(random, 32))
  return {
    verifier,
    challenge: encodeBase64url(sha256(ascii(verifier))),
    state,
    redirectUrl: `${AUTH_CALLBACK}?state=${state}`,
  }
}

export type AuthCallback =
  | { kind: 'code'; code: string }
  | { kind: 'denied'; reason: string }
  /** Not this transaction's callback (stale, forged or malformed): ignore it. */
  | { kind: 'invalid' }

const CODE = /^[A-Za-z0-9._~-]{1,512}$/
const MAX_URL = 4096

/** `a=1&b=2` into a map; duplicate or undecodable keys make the whole part invalid. */
function params(part: string): Map<string, string> | null {
  const out = new Map<string, string>()
  if (part === '') return out
  for (const pair of part.split('&')) {
    const eq = pair.indexOf('=')
    const rawKey = eq < 0 ? pair : pair.slice(0, eq)
    const rawValue = eq < 0 ? '' : pair.slice(eq + 1)
    let key: string, value: string
    try {
      key = decodeURIComponent(rawKey.replace(/\+/g, ' '))
      value = decodeURIComponent(rawValue.replace(/\+/g, ' '))
    } catch {
      return null
    }
    if (out.has(key)) return null
    out.set(key, value)
  }
  return out
}

/** Bounded, single-line, printable text for the signed-out message. */
function reasonText(value: string): string {
  let out = ''
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0
    out += code < 0x20 || code === 0x7f ? ' ' : char
  }
  return out.replace(/ {2,}/g, ' ').trim().slice(0, 200)
}

/**
 * Accepts only `phosphor://auth/callback?…` whose state equals the transaction's.
 * Parsed by hand: React Native's URL is a loose regex shim, not a validating parser.
 */
export function parseAuthCallback(url: string, transaction: AuthTransaction): AuthCallback {
  const prefix = `${AUTH_CALLBACK}?`
  if (typeof url !== 'string' || url.length > MAX_URL || !url.startsWith(prefix)) {
    return { kind: 'invalid' }
  }
  const rest = url.slice(prefix.length)
  const hash = rest.indexOf('#')
  const query = params(hash < 0 ? rest : rest.slice(0, hash))
  const fragment = params(hash < 0 ? '' : rest.slice(hash + 1))
  if (!query || !fragment || query.get('state') !== transaction.state) return { kind: 'invalid' }
  const error =
    query.get('error_description') ??
    fragment.get('error_description') ??
    query.get('error_code') ??
    fragment.get('error_code') ??
    query.get('error') ??
    fragment.get('error')
  if (error !== undefined) return { kind: 'denied', reason: reasonText(error) || 'denied' }
  const code = query.get('code')
  return code !== undefined && CODE.test(code) ? { kind: 'code', code } : { kind: 'invalid' }
}
