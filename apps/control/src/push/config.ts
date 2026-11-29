import { createPrivateKey, type KeyObject } from 'node:crypto'

/** Apple's token-based provider authentication: a .p8 key, its id, the team and the app. */
export interface ApnsConfig {
  readonly key: KeyObject
  readonly keyId: string
  readonly teamId: string
  /** The app's bundle id, sent as `apns-topic`. */
  readonly topic: string
}
/** A Google service account allowed to send FCM messages for one Firebase project. */
export interface FcmConfig {
  readonly projectId: string
  readonly clientEmail: string
  readonly key: KeyObject
}
export interface NativePushConfig {
  readonly apns: ApnsConfig | null
  readonly fcm: FcmConfig | null
}

const APPLE_ID = /^[A-Z0-9]{10}$/
const BUNDLE_ID = /^[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63}){1,8}$/
const PROJECT_ID = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/
const SERVICE_EMAIL = /^[a-z0-9-]{1,63}@[a-z0-9-]{1,63}\.iam\.gserviceaccount\.com$/

/** A PEM private key, accepting `\n` escapes as env files often hold them. Never echoed. */
function pemKey(name: string, value: string, type: 'ec' | 'rsa'): KeyObject {
  if (value.length > 8192) throw new Error(`Invalid ${name}`)
  let key: KeyObject
  try {
    key = createPrivateKey(value.replace(/\\n/g, '\n'))
  } catch {
    throw new Error(`Invalid ${name}`)
  }
  const details = key.asymmetricKeyDetails
  if (
    key.asymmetricKeyType !== type ||
    (type === 'ec' && details?.namedCurve !== 'prime256v1') ||
    (type === 'rsa' && (details?.modulusLength ?? 0) < 2048)
  )
    throw new Error(`Invalid ${name}`)
  return key
}

function parseApns(env: NodeJS.ProcessEnv): ApnsConfig | null {
  const names = ['CONTROL_APNS_KEY', 'CONTROL_APNS_KEY_ID', 'CONTROL_APNS_TEAM_ID'] as const
  const topicName = 'CONTROL_APNS_TOPIC'
  const values = [...names, topicName].map((name) => env[name])
  if (values.every((value) => value === undefined || value === '')) return null
  if (values.some((value) => !value)) throw new Error('Invalid CONTROL_APNS_*: set all four')
  const [key, keyId, teamId, topic] = values as string[]
  if (!APPLE_ID.test(keyId!)) throw new Error('Invalid CONTROL_APNS_KEY_ID')
  if (!APPLE_ID.test(teamId!)) throw new Error('Invalid CONTROL_APNS_TEAM_ID')
  if (topic!.length > 155 || !BUNDLE_ID.test(topic!)) throw new Error(`Invalid ${topicName}`)
  return {
    key: pemKey('CONTROL_APNS_KEY', key!, 'ec'),
    keyId: keyId!,
    teamId: teamId!,
    topic: topic!,
  }
}

function parseFcm(value: string | undefined): FcmConfig | null {
  if (value === undefined || value === '') return null
  const invalid = () => new Error('Invalid CONTROL_FCM_SERVICE_ACCOUNT')
  if (value.length > 16_384) throw invalid()
  let account: unknown
  try {
    account = JSON.parse(value)
  } catch {
    throw invalid()
  }
  if (typeof account !== 'object' || account === null) throw invalid()
  const record = account as Record<string, unknown>
  const { type, project_id: projectId, client_email: clientEmail, private_key: key } = record
  if (
    type !== 'service_account' ||
    typeof projectId !== 'string' ||
    !PROJECT_ID.test(projectId) ||
    typeof clientEmail !== 'string' ||
    !SERVICE_EMAIL.test(clientEmail) ||
    typeof key !== 'string'
  )
    throw invalid()
  // The account's own token_uri is ignored: tokens come only from Google's endpoint.
  return { projectId, clientEmail, key: pemKey('CONTROL_FCM_SERVICE_ACCOUNT', key, 'rsa') }
}

/**
 * Native push credentials. Each provider is all-or-nothing and absent by default; a
 * partial or malformed setting fails startup instead of silently running without it.
 */
export function parseNativePushConfig(env: NodeJS.ProcessEnv): NativePushConfig {
  return { apns: parseApns(env), fcm: parseFcm(env.CONTROL_FCM_SERVICE_ACCOUNT) }
}
