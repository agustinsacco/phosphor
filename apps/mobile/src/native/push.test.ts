import { randomUUID } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { laneLink, nativeIntentPath, parseNativeLink } from './deep-links'
import { createPushOptIn, isDevicePushToken, parseNativePushData, type PushPorts } from './push'

describe('parseNativePushData', () => {
  it('accepts exactly {v, hostId, laneId, kind}, from APNs numbers or FCM strings', () => {
    const hostId = randomUUID()
    const laneId = randomUUID()
    expect(parseNativePushData({ v: 1, hostId, laneId, kind: 'needs-input' })).toEqual({
      hostId,
      laneId,
      kind: 'needs-input',
    })
    expect(parseNativePushData({ v: '1', hostId, laneId, kind: 'finished' })).not.toBeNull()
    for (const data of [
      { v: 1, hostId, laneId, kind: 'approve' },
      { v: 1, hostId, laneId, kind: 'failed', title: 'leak' },
      { v: 2, hostId, laneId, kind: 'failed' },
      { v: 1, hostId: 'x', laneId, kind: 'failed' },
      null,
      [],
    ])
      expect(parseNativePushData(data)).toBeNull()
  })
})

describe('createPushOptIn', () => {
  const token = {
    platform: 'apns' as const,
    token: 'ab'.repeat(32),
    environment: 'production' as const,
  }
  function ports(overrides: Partial<PushPorts> = {}): PushPorts {
    return {
      permission: async () => 'undetermined',
      requestPermission: vi.fn(async () => 'granted' as const),
      deviceToken: async () => token,
      register: vi.fn(async () => true),
      unregister: async () => true,
      ...overrides,
    }
  }

  it('asks nothing and reports unavailable while Control has no relay', async () => {
    const p = ports({ register: undefined })
    expect(await createPushOptIn(p).enable()).toBe('unavailable')
    expect(p.requestPermission).not.toHaveBeenCalled()
  })

  it('asks once on opt-in, then registers the native token', async () => {
    const p = ports()
    expect(await createPushOptIn(p).enable()).toBe('registered')
    expect(p.register).toHaveBeenCalledWith(token)
    expect(await createPushOptIn(ports({ requestPermission: async () => 'denied' })).enable()).toBe(
      'denied',
    )
    const noFirebase = ports({
      deviceToken: async () => Promise.reject(new Error('no google-services')),
    })
    expect(await createPushOptIn(noFirebase).enable()).toBe('unavailable')
    const bad = ports({ deviceToken: async () => ({ platform: 'apns', token: 'zz' }) })
    expect(await createPushOptIn(bad).enable()).toBe('failed')
  })

  it('checks token shapes per platform', () => {
    expect(isDevicePushToken(token)).toBe(true)
    expect(isDevicePushToken({ platform: 'apns', token: token.token })).toBe(false)
    expect(isDevicePushToken({ platform: 'fcm', token: 'a'.repeat(40) })).toBe(true)
    expect(isDevicePushToken({ platform: 'fcm', token: 'a b'.repeat(20) })).toBe(false)
  })
})

describe('deep links', () => {
  it('parses lane and auth links and routes them home; nothing carries authority', () => {
    const hostId = randomUUID()
    const laneId = randomUUID()
    expect(parseNativeLink(laneLink(hostId, laneId))).toEqual({ kind: 'lane', hostId, laneId })
    expect(parseNativeLink('phosphor://auth/callback?state=s&code=c')).toEqual({
      kind: 'auth-callback',
    })
    expect(parseNativeLink('phosphor://')).toEqual({ kind: 'home' })
    expect(parseNativeLink('phosphor://hosts/x/lanes/y')).toBeNull()
    expect(parseNativeLink('phosphor://approve?id=1')).toBeNull()
    expect(nativeIntentPath('phosphor://auth/callback?state=s&code=c')).toBe('/')
    expect(nativeIntentPath(`/hosts/${hostId}/lanes/${laneId}`)).toBe('/')
    expect(nativeIntentPath('/settings')).toBe('/settings')
  })
})
