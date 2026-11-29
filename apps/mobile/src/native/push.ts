import { isUuid } from '@phosphor/shared/control-api'
import { WEB_PUSH_KINDS } from '@phosphor/shared/host-protocol-web-push'

/**
 * Native push (APNs / FCM), opt-in only. A Host cannot hold Phosphor's APNs key
 * or FCM credentials, so delivery needs a Control relay that does not exist yet
 * (README, Push: the proposed contract). Until Control serves it, `register` is
 * absent and opting in reports `unavailable` after asking nothing of Control.
 *
 * A notification names a lane and a kind only, never its title or content, and
 * offers no actions: tapping it opens the app, where approvals still need the
 * foreground biometric check (approval.ts).
 */
export type NativePushKind = (typeof WEB_PUSH_KINDS)[number]
export interface NativePushTarget {
  hostId: string
  laneId: string
  kind: NativePushKind
}

/** The relay's data block, exactly `{v: 1, hostId, laneId, kind}` with string values. */
export function parseNativePushData(data: unknown): NativePushTarget | null {
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return null
  const record = data as Record<string, unknown>
  const keys = Object.keys(record).sort()
  if (keys.join() !== 'hostId,kind,laneId,v') return null
  // FCM data values are strings; APNs keeps JSON numbers.
  if (record.v !== 1 && record.v !== '1') return null
  const { hostId, laneId, kind } = record
  if (!isUuid(hostId) || !isUuid(laneId)) return null
  if (!(WEB_PUSH_KINDS as readonly unknown[]).includes(kind)) return null
  return { hostId, laneId, kind: kind as NativePushKind }
}

export interface DevicePushToken {
  platform: 'apns' | 'fcm'
  token: string
  /** APNs only: which gateway this build's provisioning profile talks to. */
  environment?: 'production' | 'development'
}

const APNS_TOKEN = /^[0-9a-f]{64,200}$/
const FCM_TOKEN = /^[A-Za-z0-9:_-]{32,4096}$/

export function isDevicePushToken(value: DevicePushToken): boolean {
  return value.platform === 'apns'
    ? APNS_TOKEN.test(value.token) &&
        (value.environment === 'production' || value.environment === 'development')
    : FCM_TOKEN.test(value.token) && value.environment === undefined
}

export type PushPermission = 'granted' | 'denied' | 'undetermined'
export type PushOptIn = 'registered' | 'denied' | 'unavailable' | 'failed'

export interface PushPorts {
  permission(): Promise<PushPermission>
  /** Shows the system prompt; call only from the person's explicit opt-in. */
  requestPermission(): Promise<PushPermission>
  deviceToken(): Promise<DevicePushToken>
  /** Absent until Control serves native push registration. */
  register?(token: DevicePushToken): Promise<boolean>
  unregister?(): Promise<boolean>
}

export function createPushOptIn(ports: PushPorts) {
  return {
    async enable(): Promise<PushOptIn> {
      if (!ports.register) return 'unavailable'
      let permission = await ports.permission().catch((): PushPermission => 'undetermined')
      if (permission === 'undetermined')
        permission = await ports.requestPermission().catch((): PushPermission => 'denied')
      if (permission !== 'granted') return 'denied'
      let token: DevicePushToken
      try {
        token = await ports.deviceToken()
      } catch {
        // No google-services.json (Android) or no aps-environment (iOS) in this build.
        return 'unavailable'
      }
      if (!isDevicePushToken(token)) return 'failed'
      return (await ports.register(token).catch(() => false)) ? 'registered' : 'failed'
    },
    async disable(): Promise<boolean> {
      if (!ports.unregister) return true
      return ports.unregister().catch(() => false)
    },
  }
}
