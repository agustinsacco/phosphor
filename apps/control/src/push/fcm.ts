import { NATIVE_PUSH_ALERTS, type NativePushKind } from '@phosphor/shared/control-api'
import { readBytes } from '../http'
import type { ProviderLog, ProviderOutcome } from './apns'
import type { FcmConfig } from './config'
import { signJwt } from './jwt'
import type { NativePushTarget } from './sender'

export const FCM_ENDPOINTS = {
  token: 'https://oauth2.googleapis.com/token',
  api: 'https://fcm.googleapis.com',
} as const

export const FCM_LIMITS = {
  requestMs: 5_000,
  responseBytes: 16_384,
  /** Refresh an access token this long before Google says it expires. */
  refreshMarginMs: 5 * 60_000,
  ttl: '21600s',
}

const SCOPE = 'https://www.googleapis.com/auth/firebase.messaging'

export interface FcmPorts {
  fetch: typeof fetch
  now(): number
  log: ProviderLog
  /** Tests point both at a fake; production uses Google's fixed endpoints. */
  endpoints?: Record<keyof typeof FCM_ENDPOINTS, string>
}

/**
 * Data-only, so expo-notifications presents it (its `title` and `message` keys) and hands
 * the app `body` as the notification's data, as it does for APNs.
 */
export function fcmMessage(token: string, kind: NativePushKind, ref: string) {
  const alert = NATIVE_PUSH_ALERTS[kind]
  return {
    message: {
      token,
      data: {
        title: alert.title,
        message: alert.body,
        body: JSON.stringify({ v: 1, kind, ref }),
      },
      android: { priority: kind === 'needs-input' ? 'high' : 'normal', ttl: FCM_LIMITS.ttl },
    },
  }
}

async function readJson(response: Response): Promise<unknown> {
  try {
    const bytes = await readBytes(response.body, FCM_LIMITS.responseBytes)
    return JSON.parse(new TextDecoder().decode(bytes))
  } catch {
    return null
  }
}

/** FCM v1's error code (`UNREGISTERED`, `INVALID_ARGUMENT`, ...) or a status word. */
function errorCode(value: unknown): string {
  const error = (value as { error?: { status?: unknown; details?: unknown } } | null)?.error
  const details = Array.isArray(error?.details) ? (error.details as unknown[]) : []
  for (const detail of details) {
    const code = (detail as { errorCode?: unknown } | null)?.errorCode
    if (typeof code === 'string' && /^[A-Z_]{1,64}$/.test(code)) return code
  }
  return typeof error?.status === 'string' && /^[A-Z_]{1,64}$/.test(error.status)
    ? error.status
    : 'other'
}

/** FCM HTTP v1 with a service-account OAuth token, cached until shortly before it expires. */
export function createFcmProvider(config: FcmConfig, ports: FcmPorts) {
  const endpoints = ports.endpoints ?? FCM_ENDPOINTS
  let cached: { value: string; until: number } | null = null
  let pending: Promise<string | null> | null = null

  async function exchange(): Promise<string | null> {
    const iat = Math.floor(ports.now() / 1000)
    const assertion = signJwt(
      'RS256',
      config.key,
      {},
      { iss: config.clientEmail, scope: SCOPE, aud: FCM_ENDPOINTS.token, iat, exp: iat + 3600 },
    )
    try {
      const response = await ports.fetch(endpoints.token, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(FCM_LIMITS.requestMs),
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
          assertion,
        }).toString(),
      })
      const value = (await readJson(response)) as { access_token?: unknown; expires_in?: unknown }
      const expires = Number(value?.expires_in)
      if (!response.ok || typeof value?.access_token !== 'string' || !(expires > 0)) {
        ports.log({ platform: 'fcm', status: response.status, reason: 'oauth' })
        return null
      }
      cached = {
        value: value.access_token,
        until: ports.now() + expires * 1000 - FCM_LIMITS.refreshMarginMs,
      }
      return cached.value
    } catch {
      ports.log({ platform: 'fcm', status: 0, reason: 'oauth' })
      return null
    }
  }
  function accessToken(): Promise<string | null> {
    if (cached && ports.now() < cached.until) return Promise.resolve(cached.value)
    pending ??= exchange().finally(() => (pending = null))
    return pending
  }
  return {
    async send(target: NativePushTarget, kind: NativePushKind): Promise<ProviderOutcome> {
      const { registration } = target
      if (registration.platform !== 'fcm') return 'failed'
      const token = await accessToken()
      if (!token) return 'failed'
      let status = 0
      let reason = 'unreachable'
      try {
        const response = await ports.fetch(
          `${endpoints.api}/v1/projects/${config.projectId}/messages:send`,
          {
            method: 'POST',
            redirect: 'error',
            signal: AbortSignal.timeout(FCM_LIMITS.requestMs),
            headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
            body: JSON.stringify(fcmMessage(registration.token, kind, target.ref)),
          },
        )
        status = response.status
        reason = response.ok ? 'ok' : errorCode(await readJson(response))
        if (response.ok) void response.body?.cancel().catch(() => undefined)
      } catch {
        // Timeout or network failure: reported as status 0.
      }
      ports.log({ platform: 'fcm', status, reason })
      if (status === 200) return 'sent'
      // Only Google's explicit word: a bare 404 is also a wrong project, not a dead token.
      if (reason === 'UNREGISTERED') return 'gone'
      if (status === 401) cached = null
      return 'failed'
    },
  }
}
