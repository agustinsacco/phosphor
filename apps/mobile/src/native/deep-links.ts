import { isUuid } from '@phosphor/shared/control-api'
import { AUTH_CALLBACK } from './config'

/**
 * The `phosphor://` links the app answers. A link only ever opens the app to a
 * place; it never carries authority (no approve, send or sign-in by URL). The
 * auth callback belongs to the browser session that is waiting for it.
 */
export type NativeLink =
  { kind: 'auth-callback' } | { kind: 'lane'; hostId: string; laneId: string } | { kind: 'home' }

const SCHEME = 'phosphor://'

export function laneLink(hostId: string, laneId: string): string {
  return `${SCHEME}hosts/${hostId}/lanes/${laneId}`
}

export function parseNativeLink(url: string): NativeLink | null {
  if (typeof url !== 'string' || url.length > 4096) return null
  if (url === AUTH_CALLBACK || url.startsWith(`${AUTH_CALLBACK}?`)) return { kind: 'auth-callback' }
  if (!url.startsWith(SCHEME)) return null
  const path = url.slice(SCHEME.length).split(/[?#]/)[0] ?? ''
  if (path === '' || path === '/') return { kind: 'home' }
  const parts = path.split('/')
  if (
    parts.length === 4 &&
    parts[0] === 'hosts' &&
    parts[2] === 'lanes' &&
    isUuid(parts[1]) &&
    isUuid(parts[3])
  )
    return { kind: 'lane', hostId: parts[1], laneId: parts[3] }
  return null
}

/**
 * For Expo Router's `app/+native-intent.tsx` `redirectSystemPath`: the auth
 * callback and lane links land on `/` (the router has no such routes; the
 * waiting browser session and the push listener take them), anything else is
 * left to the router.
 */
export function nativeIntentPath(path: string): string {
  const link = parseNativeLink(path) ?? parseNativeLink(`${SCHEME}${path.replace(/^\/+/, '')}`)
  return link ? '/' : path
}
