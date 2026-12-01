import * as Application from 'expo-application'
import * as Notifications from 'expo-notifications'
import { Platform } from 'react-native'
import {
  nativePushTarget,
  type DevicePushToken,
  type NativePushTarget,
  type PushPermission,
  type PushPorts,
} from './push'

const permission = (status: string): PushPermission =>
  status === 'granted' ? 'granted' : status === 'denied' ? 'denied' : 'undetermined'

export const platformPush: Omit<PushPorts, 'register' | 'unregister'> = {
  permission: async () => permission((await Notifications.getPermissionsAsync()).status),
  requestPermission: async () =>
    permission(
      (
        await Notifications.requestPermissionsAsync({
          ios: { allowAlert: true, allowBadge: false, allowSound: true },
        })
      ).status,
    ),
  async deviceToken(): Promise<DevicePushToken> {
    // The platform's own token (APNs / FCM), not an Expo push token: no third relay.
    const token = await Notifications.getDevicePushTokenAsync()
    if (typeof token.data !== 'string') throw new Error('push-token')
    if (Platform.OS !== 'ios') return { platform: 'fcm', token: token.data }
    const environment = await Application.getIosPushNotificationServiceEnvironmentAsync()
    if (!environment) throw new Error('push-environment')
    return { platform: 'apns', token: token.data.toLowerCase(), environment }
  },
}

/**
 * Foreground notifications show in the list without sound. A tap with the default action
 * calls `open`, which should show the inbox: the notification names no lane. There are no
 * other actions to honour. Returns the unsubscribe.
 */
export function listenForAttentionTaps(open: (target: NativePushTarget) => void): () => void {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: false,
      shouldSetBadge: false,
    }),
  })
  const handle = (response: Notifications.NotificationResponse | null) => {
    if (!response || response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return
    const target = nativePushTarget(response.notification.request.content.data)
    if (target) open(target)
  }
  // The tap that launched the app, then every later one.
  handle(Notifications.getLastNotificationResponse())
  Notifications.clearLastNotificationResponse()
  const subscription = Notifications.addNotificationResponseReceivedListener(handle)
  return () => subscription.remove()
}
