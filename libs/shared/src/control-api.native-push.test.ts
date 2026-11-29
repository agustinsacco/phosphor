import { describe, expect, it } from 'vitest'
import {
  NATIVE_PUSH_ALERTS,
  NATIVE_PUSH_KINDS,
  parseNativePushData,
  parseNativePushNotifyRequest,
  parseNativePushNotifyResponse,
  parseNativePushRegistration,
} from './control-api'

const APNS = 'ab'.repeat(32)
const FCM = 'fcm-token:' + 'A'.repeat(140)
const REF = 'AAAAAAAAAAAAAAAAAAAAAA'

describe('parseNativePushRegistration', () => {
  it('keeps an APNs token with its gateway and an FCM token without one', () => {
    expect(
      parseNativePushRegistration({ platform: 'apns', token: APNS, environment: 'development' }),
    ).toEqual({ ok: true, value: { platform: 'apns', token: APNS, environment: 'development' } })
    expect(parseNativePushRegistration({ platform: 'fcm', token: FCM, extra: 1 })).toEqual({
      ok: true,
      value: { platform: 'fcm', token: FCM },
    })
  })

  it.each([
    { platform: 'apns', token: APNS },
    { platform: 'apns', token: APNS.toUpperCase(), environment: 'production' },
    { platform: 'apns', token: 'ab', environment: 'production' },
    { platform: 'fcm', token: FCM, environment: 'production' },
    { platform: 'fcm', token: 'short' },
    { platform: 'fcm', token: 'has space'.repeat(10) },
    { platform: 'expo', token: FCM },
    null,
    [],
  ])('refuses %j', (value) => {
    expect(parseNativePushRegistration(value).ok).toBe(false)
  })
})

describe('parseNativePushNotifyRequest', () => {
  it('keeps exactly version, kind and reference: nothing about the lane', () => {
    expect(
      parseNativePushNotifyRequest({ v: 1, kind: 'needs-input', ref: REF, laneId: 'x' }),
    ).toEqual({ ok: true, value: { v: 1, kind: 'needs-input', ref: REF } })
  })

  it.each([
    { v: 2, kind: 'finished', ref: REF },
    { v: 1, kind: 'routine-finished', ref: REF },
    { v: 1, kind: 'finished', ref: REF.slice(1) },
    { v: 1, kind: 'finished', ref: `${REF.slice(1)}=` },
  ])('refuses %j', (value) => {
    expect(parseNativePushNotifyRequest(value).ok).toBe(false)
  })
})

describe('parseNativePushNotifyResponse', () => {
  it('reads every outcome and refuses a delivery count it cannot have', () => {
    expect(parseNativePushNotifyResponse({ outcome: 'sent', sent: 2, failed: 1 }).ok).toBe(true)
    expect(parseNativePushNotifyResponse({ outcome: 'unconfigured', sent: 0, failed: 0 })).toEqual({
      ok: true,
      value: { outcome: 'unconfigured', sent: 0, failed: 0 },
    })
    expect(parseNativePushNotifyResponse({ outcome: 'unconfigured', sent: 1, failed: 0 }).ok).toBe(
      false,
    )
    expect(parseNativePushNotifyResponse({ outcome: 'sent', sent: -1, failed: 0 }).ok).toBe(false)
    expect(parseNativePushNotifyResponse({ outcome: 'ok', sent: 0, failed: 0 }).ok).toBe(false)
  })
})

describe('parseNativePushData', () => {
  it('reads exactly the relay payload', () => {
    expect(parseNativePushData({ v: 1, kind: 'failed', ref: REF })).toEqual({
      v: 1,
      kind: 'failed',
      ref: REF,
    })
  })

  it.each([
    { v: '1', kind: 'failed', ref: REF },
    { v: 1, kind: 'failed', ref: REF, laneId: 'x' },
    { v: 1, kind: 'failed' },
    { v: 1, kind: 'other', ref: REF },
    'string',
  ])('refuses %j', (value) => {
    expect(parseNativePushData(value)).toBeNull()
  })
})

it('has a generic alert for every kind that names no lane, machine or content', () => {
  expect(Object.keys(NATIVE_PUSH_ALERTS).sort()).toEqual([...NATIVE_PUSH_KINDS].sort())
  for (const alert of Object.values(NATIVE_PUSH_ALERTS)) {
    expect(alert.title).toBe('Phosphor')
    expect(alert.body).toMatch(/^A lane [a-z ]+\.$/)
  }
})
