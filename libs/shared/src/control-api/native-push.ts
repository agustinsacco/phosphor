/**
 * Native push (APNs / FCM) relayed by control. A Host cannot hold Phosphor's APNs key
 * or FCM credentials, so it tells control "this owner has attention" and control
 * delivers a generic alert to the owner's registered phones. Control stays out of
 * the lane data path: the Host sends a kind and an opaque per-event reference only,
 * never a lane id, title, prompt, path or operation, and the phone receives the
 * same. Tapping opens the app's inbox, which reads the lane from the Host directly.
 *
 * Routes stay apart from CONTROL_ROUTES so the v1 route inventory never moves.
 * Reached through `../control-api`.
 */

import { CONTROL_API_PREFIX, CONTROL_ROUTES } from './constants'
import { fail, isRecord, ok, oneOf, type Parsed } from './fields'

export const NATIVE_PUSH_ROUTES = {
  /** POST, Host-signed: `NativePushNotifyRequest` answered as `NativePushNotifyResponse`. */
  hostPush: `${CONTROL_API_PREFIX}/hosts/self/push`,
} as const

/**
 * PUT `NativePushRegistration` / DELETE (empty body), user Bearer only: this install's
 * device token. Both answer 204. A browser session is refused; browsers use Web Push.
 */
export const nativePushRoute = (clientId: string): string =>
  `${CONTROL_ROUTES.clients}/${clientId}/push`

export const NATIVE_PUSH_KINDS = ['finished', 'needs-input', 'failed'] as const
export type NativePushKind = (typeof NATIVE_PUSH_KINDS)[number]

export const NATIVE_PUSH_LIMITS = {
  /** Registered phones per account; past it registration answers `conflict`. */
  devicesPerAccount: 20,
  /** Notify calls one Host may make per minute. */
  notifyPerMinute: 60,
  /** Registration writes one account may make per minute. */
  registrationsPerMinute: 10,
  /** How long control remembers a reference, so a Host's retry never alerts twice. */
  dedupeSec: 600,
} as const

const APNS_TOKEN = /^[0-9a-f]{64,200}$/
const FCM_TOKEN = /^[A-Za-z0-9:_-]{32,1024}$/
/** 16 random bytes as unpadded base64url. */
const REF = /^[A-Za-z0-9_-]{22}$/

export type NativePushRegistration =
  | {
      readonly platform: 'apns'
      readonly token: string
      /** The gateway this build's provisioning profile talks to. */
      readonly environment: 'production' | 'development'
    }
  | { readonly platform: 'fcm'; readonly token: string }

export function parseNativePushRegistration(value: unknown): Parsed<NativePushRegistration> {
  if (!isRecord(value)) return fail('body')
  const { platform, token, environment } = value
  if (platform === 'apns') {
    if (typeof token !== 'string' || !APNS_TOKEN.test(token)) return fail('token')
    if (!oneOf(['production', 'development'] as const, environment)) return fail('environment')
    return ok({ platform, token, environment })
  }
  if (platform === 'fcm') {
    if (typeof token !== 'string' || !FCM_TOKEN.test(token)) return fail('token')
    if (environment !== undefined) return fail('environment')
    return ok({ platform, token })
  }
  return fail('platform')
}

export const isNativePushRef = (value: unknown): value is string =>
  typeof value === 'string' && REF.test(value)

/** What a Host tells control. The Host and its owner come from the signature. */
export interface NativePushNotifyRequest {
  readonly v: 1
  readonly kind: NativePushKind
  /** Fresh per attention event; reused only by a retry of the same event. */
  readonly ref: string
}

export function parseNativePushNotifyRequest(value: unknown): Parsed<NativePushNotifyRequest> {
  if (!isRecord(value) || value.v !== 1) return fail('body')
  if (!oneOf(NATIVE_PUSH_KINDS, value.kind)) return fail('kind')
  if (!isNativePushRef(value.ref)) return fail('ref')
  return ok({ v: 1, kind: value.kind, ref: value.ref })
}

/**
 * `sent`: at least one provider accepted. `failed`: devices exist and none accepted.
 * `unconfigured`: this control has no APNs or FCM credentials, so nothing was sent.
 * `duplicate`: the reference was already handled. `sent` counts accepted deliveries.
 */
export const NATIVE_PUSH_OUTCOMES = [
  'sent',
  'failed',
  'no-devices',
  'duplicate',
  'unconfigured',
] as const
export interface NativePushNotifyResponse {
  readonly outcome: (typeof NATIVE_PUSH_OUTCOMES)[number]
  readonly sent: number
  readonly failed: number
}

const count = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 1000

export function parseNativePushNotifyResponse(value: unknown): Parsed<NativePushNotifyResponse> {
  if (!isRecord(value) || !oneOf(NATIVE_PUSH_OUTCOMES, value.outcome)) return fail('outcome')
  if (!count(value.sent) || !count(value.failed)) return fail('count')
  if (value.outcome !== 'sent' && value.sent !== 0) return fail('count')
  return ok({ outcome: value.outcome, sent: value.sent, failed: value.failed })
}

/**
 * The notification's data as the phone reads it (expo-notifications surfaces the JSON
 * object under the payload's `body` key on both platforms). Exactly these keys.
 */
export interface NativePushData {
  readonly v: 1
  readonly kind: NativePushKind
  readonly ref: string
}

export function parseNativePushData(value: unknown): NativePushData | null {
  if (!isRecord(value)) return null
  if (Object.keys(value).sort().join() !== 'kind,ref,v' || value.v !== 1) return null
  if (!oneOf(NATIVE_PUSH_KINDS, value.kind) || !isNativePushRef(value.ref)) return null
  return { v: 1, kind: value.kind, ref: value.ref }
}

/** The only text a phone shows: no lane, machine or content, visible on a locked screen. */
export const NATIVE_PUSH_ALERTS: Readonly<
  Record<NativePushKind, { readonly title: string; readonly body: string }>
> = {
  finished: { title: 'Phosphor', body: 'A lane finished.' },
  'needs-input': { title: 'Phosphor', body: 'A lane needs your input.' },
  failed: { title: 'Phosphor', body: 'A lane stopped with an error.' },
}
