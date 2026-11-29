import { generateKeyPairSync } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { parseConfig } from '../config'
import { parseNativePushConfig } from './config'

const ecPem = () =>
  generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
    .privateKey.export({ type: 'pkcs8', format: 'pem' })
    .toString()
const rsaPem = (modulusLength = 2048) =>
  generateKeyPairSync('rsa', { modulusLength })
    .privateKey.export({ type: 'pkcs8', format: 'pem' })
    .toString()
const apns = (key = ecPem()) => ({
  CONTROL_APNS_KEY: key.replace(/\n/g, '\\n'),
  CONTROL_APNS_KEY_ID: 'ABC123DEFG',
  CONTROL_APNS_TEAM_ID: 'TEAM123456',
  CONTROL_APNS_TOPIC: 'works.phosphor.mobile',
})
const account = (overrides: Record<string, unknown> = {}) =>
  JSON.stringify({
    type: 'service_account',
    project_id: 'phosphor-mobile',
    client_email: 'push@phosphor-mobile.iam.gserviceaccount.com',
    private_key: rsaPem(),
    token_uri: 'https://attacker.example/token',
    ...overrides,
  })

describe('parseNativePushConfig', () => {
  it('is off unless configured, and the default control config has no push', () => {
    expect(parseNativePushConfig({})).toEqual({ apns: null, fcm: null })
    expect(parseConfig({}).push).toEqual({ apns: null, fcm: null })
  })

  it('reads an APNs .p8 key with escaped newlines and its ids', () => {
    const config = parseNativePushConfig(apns())
    expect(config.apns).toMatchObject({
      keyId: 'ABC123DEFG',
      teamId: 'TEAM123456',
      topic: 'works.phosphor.mobile',
    })
    expect(config.apns?.key.asymmetricKeyDetails?.namedCurve).toBe('prime256v1')
    expect(config.fcm).toBeNull()
  })

  it('refuses a partial or malformed APNs setting without echoing it', () => {
    const secret = ecPem()
    const full = apns(secret)
    for (const env of [
      { ...full, CONTROL_APNS_TOPIC: undefined },
      { ...full, CONTROL_APNS_KEY_ID: 'short' },
      { ...full, CONTROL_APNS_TEAM_ID: 'lowercase1' },
      { ...full, CONTROL_APNS_TOPIC: 'nodots' },
      { ...full, CONTROL_APNS_KEY: rsaPem() },
      {
        ...full,
        CONTROL_APNS_KEY: generateKeyPairSync('ec', { namedCurve: 'secp384r1' })
          .privateKey.export({ type: 'pkcs8', format: 'pem' })
          .toString(),
      },
      { ...full, CONTROL_APNS_KEY: 'not a key' },
    ]) {
      let message = ''
      try {
        parseNativePushConfig(env)
      } catch (error) {
        message = (error as Error).message
      }
      expect(message).toMatch(/^Invalid CONTROL_APNS_/)
      expect(message).not.toContain(secret.slice(40, 80))
    }
  })

  it('reads an FCM service account and ignores its token_uri', () => {
    const { fcm } = parseNativePushConfig({ CONTROL_FCM_SERVICE_ACCOUNT: account() })
    expect(fcm).toMatchObject({
      projectId: 'phosphor-mobile',
      clientEmail: 'push@phosphor-mobile.iam.gserviceaccount.com',
    })
    expect(fcm).not.toHaveProperty('tokenUri')
  })

  it.each([
    'not json',
    account({ type: 'authorized_user' }),
    account({ project_id: 'Bad_Project' }),
    account({ client_email: 'someone@gmail.com' }),
    account({ private_key: ecPem() }),
  ])('refuses a malformed FCM service account', (value) => {
    expect(() => parseNativePushConfig({ CONTROL_FCM_SERVICE_ACCOUNT: value })).toThrow(
      'Invalid CONTROL_FCM_SERVICE_ACCOUNT',
    )
  })
})
