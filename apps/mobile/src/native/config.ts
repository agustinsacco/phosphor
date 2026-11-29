/**
 * Public build-time configuration for the native account, from `app.json`
 * `expo.extra.phosphor`. Every value is public by design: Supabase's publishable
 * key and the Control origin ship in Desktop too. A secret (`sb_secret_…`) key is
 * refused so a wrong paste can never reach a phone bundle.
 */

export const AUTH_CALLBACK = 'phosphor://auth/callback'

export interface NativeConfig {
  /** Control origin that issues Host grants, e.g. https://phosphor.saccolabs.com. */
  readonly controlUrl: string
  readonly supabase: { readonly url: string; readonly key: string }
  /**
   * Native push registration with control. Off by default: turn it on only in a build
   * whose control has APNs / FCM credentials and whose native project has push
   * entitlements. While off, opting in reports `unavailable` and sends nothing.
   */
  readonly nativePush: boolean
  /**
   * `web` hosts the shared compact shell in the packaged WebView realm; `native` (the default)
   * keeps the React Native screens until the owner signs off the new shell.
   */
  readonly shell: 'native' | 'web'
}

const ORIGIN =
  /^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/
const PUBLISHABLE_KEY = /^sb_publishable_[A-Za-z0-9_-]{8,128}$/

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** A bare lowercase https origin: no port, path, query, fragment or credentials. */
export function isHttpsOrigin(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 253 + 8 && ORIGIN.test(value)
}

/** The validated config, or null so the app shows "not configured" instead of guessing. */
export function parseNativeConfig(extra: unknown): NativeConfig | null {
  const phosphor = isRecord(extra) ? extra.phosphor : undefined
  if (!isRecord(phosphor) || !isRecord(phosphor.supabase)) return null
  const { controlUrl, nativePush, shell = 'native' } = phosphor
  const { url, key } = phosphor.supabase
  if (!isHttpsOrigin(controlUrl) || !isHttpsOrigin(url)) return null
  if (typeof key !== 'string' || !PUBLISHABLE_KEY.test(key)) return null
  if (nativePush !== undefined && typeof nativePush !== 'boolean') return null
  if (shell !== 'native' && shell !== 'web') return null
  return { controlUrl, supabase: { url, key }, nativePush: nativePush === true, shell }
}
