import { connect, constants, type ClientHttp2Session } from 'node:http2'
import { NATIVE_PUSH_ALERTS, type NativePushKind } from '@phosphor/shared/control-api'
import type { ApnsConfig } from './config'
import { signJwt } from './jwt'
import type { NativePushTarget } from './sender'

export const APNS_ORIGINS = {
  production: 'https://api.push.apple.com',
  development: 'https://api.sandbox.push.apple.com',
} as const

export const APNS_LIMITS = {
  requestMs: 5_000,
  /** Apple refuses a provider token older than an hour and one refreshed more than every 20 minutes. */
  tokenMs: 40 * 60_000,
  /** How long APNs keeps an alert for a phone that is off. */
  ttlSec: 6 * 3600,
  responseBytes: 4096,
  /** An idle connection closes; the next alert reconnects. */
  idleMs: 5 * 60_000,
}

/**
 * Apple's reasons that mean this token will never work again. `DeviceTokenNotForTopic`
 * is left out: it also means a wrong CONTROL_APNS_TOPIC, which must not wipe every token.
 */
const GONE = new Set(['BadDeviceToken', 'Unregistered'])
const STALE_PROVIDER_TOKEN = new Set(['ExpiredProviderToken', 'InvalidProviderToken'])

export type ProviderOutcome = 'sent' | 'failed' | 'gone'
/** One provider answer for logs: status and Apple's or Google's reason word, never a token. */
export type ProviderLog = (fields: { platform: string; status: number; reason: string }) => void

export interface ApnsPorts {
  now(): number
  log: ProviderLog
  /** Tests point both gateways at a local cleartext HTTP/2 server. */
  origins?: Record<keyof typeof APNS_ORIGINS, string>
}

/** The alert and the inbox reference, under `body` where expo-notifications reads data. */
export function apnsPayload(kind: NativePushKind, ref: string): string {
  const alert = NATIVE_PUSH_ALERTS[kind]
  return JSON.stringify({
    aps: {
      alert: { title: alert.title, body: alert.body },
      sound: 'default',
      'thread-id': 'phosphor',
    },
    body: { v: 1, kind, ref },
  })
}

const reasonWord = (text: string) => {
  try {
    const reason: unknown = (JSON.parse(text) as { reason?: unknown }).reason
    return typeof reason === 'string' && /^[A-Za-z]{1,64}$/.test(reason) ? reason : 'other'
  } catch {
    return 'none'
  }
}

/** Token-based APNs over HTTP/2: one connection per gateway, reused while it lives. */
export function createApnsProvider(config: ApnsConfig, ports: ApnsPorts) {
  const origins = ports.origins ?? APNS_ORIGINS
  const sessions = new Map<string, ClientHttp2Session>()
  let token: { value: string; at: number } | null = null

  function providerToken() {
    const now = ports.now()
    if (!token || now - token.at >= APNS_LIMITS.tokenMs) {
      const iat = Math.floor(now / 1000)
      token = {
        value: signJwt('ES256', config.key, { kid: config.keyId }, { iss: config.teamId, iat }),
        at: now,
      }
    }
    return token.value
  }
  function session(origin: string) {
    const open = sessions.get(origin)
    if (open && !open.closed && !open.destroyed) return open
    const fresh = connect(origin)
    const forget = () => {
      if (sessions.get(origin) === fresh) sessions.delete(origin)
    }
    fresh.on('error', forget)
    fresh.on('goaway', forget)
    fresh.on('close', forget)
    fresh.setTimeout(APNS_LIMITS.idleMs, () => fresh.close())
    fresh.unref()
    sessions.set(origin, fresh)
    return fresh
  }
  function request(target: NativePushTarget, kind: NativePushKind) {
    const { registration } = target
    if (registration.platform !== 'apns') return Promise.resolve({ status: 0, text: '' })
    return new Promise<{ status: number; text: string }>((resolve) => {
      let status = 0
      let text = ''
      let stream
      try {
        stream = session(origins[registration.environment]).request({
          ':method': 'POST',
          ':path': `/3/device/${registration.token}`,
          authorization: `bearer ${providerToken()}`,
          'apns-topic': config.topic,
          'apns-push-type': 'alert',
          'apns-priority': kind === 'needs-input' ? '10' : '5',
          'apns-expiration': String(Math.floor(ports.now() / 1000) + APNS_LIMITS.ttlSec),
          'content-type': 'application/json',
        })
      } catch {
        return resolve({ status: 0, text: '' })
      }
      stream.setEncoding('utf8')
      stream.setTimeout(APNS_LIMITS.requestMs, () => stream.close(constants.NGHTTP2_CANCEL))
      stream.on('response', (headers) => (status = Number(headers[':status']) || 0))
      stream.on('data', (chunk: string) => {
        if (text.length < APNS_LIMITS.responseBytes) text += chunk
      })
      stream.on('error', () => undefined)
      stream.on('close', () => resolve({ status, text }))
      stream.end(apnsPayload(kind, target.ref))
    })
  }
  return {
    async send(target: NativePushTarget, kind: NativePushKind): Promise<ProviderOutcome> {
      const { status, text } = await request(target, kind)
      const reason = status === 200 ? 'ok' : status ? reasonWord(text) : 'unreachable'
      ports.log({ platform: 'apns', status, reason })
      if (status === 200) return 'sent'
      if (status === 410 || (status === 400 && GONE.has(reason))) return 'gone'
      if (status === 403 && STALE_PROVIDER_TOKEN.has(reason)) token = null
      return 'failed'
    },
    close() {
      for (const open of sessions.values()) open.close()
      sessions.clear()
    },
  }
}
