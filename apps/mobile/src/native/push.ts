import {
  parseNativePushData,
  parseNativePushRegistration,
  type NativePushData,
  type NativePushRegistration,
} from '@phosphor/shared/control-api'

/**
 * Native push (APNs / FCM), opt-in only. A Host cannot hold Phosphor's APNs key or FCM
 * credentials, so control relays: the phone registers its platform token with control
 * (`PUT /api/v1/clients/:id/push`), a Host tells control a lane needs its owner, and
 * control sends a generic alert. The contract is `@phosphor/shared/control-api`
 * (`control-api/native-push.ts`).
 *
 * A notification carries a kind and an opaque reference only: no lane, machine, title or
 * content, and no actions. Tapping it opens the app's inbox, which reads lanes from the
 * Host directly; approvals still need the foreground biometric check (approval.ts).
 */
export type NativePushTarget = Pick<NativePushData, 'kind' | 'ref'>

/** The notification's data (expo-notifications' `content.data`), or null if it is not ours. */
export function nativePushTarget(data: unknown): NativePushTarget | null {
  const parsed = parseNativePushData(data)
  return parsed ? { kind: parsed.kind, ref: parsed.ref } : null
}

export type DevicePushToken = NativePushRegistration

export function isDevicePushToken(value: unknown): value is DevicePushToken {
  return parseNativePushRegistration(value).ok
}

export type PushPermission = 'granted' | 'denied' | 'undetermined'
export type PushOptIn = 'registered' | 'denied' | 'unavailable' | 'failed'

export interface PushPorts {
  permission(): Promise<PushPermission>
  /** Shows the system prompt; call only from the person's explicit opt-in. */
  requestPermission(): Promise<PushPermission>
  deviceToken(): Promise<DevicePushToken>
  /** Absent while this build's `nativePush` is off: opting in then asks nothing. */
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
