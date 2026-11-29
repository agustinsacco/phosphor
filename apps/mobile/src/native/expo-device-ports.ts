import * as Haptics from 'expo-haptics'
import * as LocalAuthentication from 'expo-local-authentication'
import * as Network from 'expo-network'
import { AppState, Platform } from 'react-native'
import type { EnrolledLevel, LocalAuthPorts } from './approval'
import type { HapticPorts } from './haptics'
import type { Signal } from './lifecycle'

export const appStateSignal: Signal<string> = {
  current: () => AppState.currentState ?? 'unknown',
  subscribe(changed) {
    const subscription = AppState.addEventListener('change', changed)
    return () => subscription.remove()
  },
}

/** Connected or not; null until the first answer, which the lifecycle treats as offline. */
export function networkSignal(): Signal<boolean | null> & { dispose(): void } {
  let connected: boolean | null = null
  const listeners = new Set<(value: boolean | null) => void>()
  const set = (value: boolean | null) => {
    if (value === connected) return
    connected = value
    for (const listener of [...listeners]) listener(value)
  }
  Network.getNetworkStateAsync().then(
    (state) => set(state?.isConnected === true),
    () => set(null),
  )
  const subscription = Network.addNetworkStateListener((state) => set(state?.isConnected === true))
  return {
    dispose: () => {
      subscription.remove()
      listeners.clear()
    },
    current: () => connected,
    subscribe(changed) {
      listeners.add(changed)
      return () => {
        listeners.delete(changed)
      }
    },
  }
}

const LEVELS: Record<number, EnrolledLevel> = {
  [LocalAuthentication.SecurityLevel.NONE]: 'none',
  [LocalAuthentication.SecurityLevel.SECRET]: 'secret',
  [LocalAuthentication.SecurityLevel.BIOMETRIC_WEAK]: 'biometric-weak',
  [LocalAuthentication.SecurityLevel.BIOMETRIC_STRONG]: 'biometric-strong',
}

export const platformLocalAuth: LocalAuthPorts = {
  enrolledLevel: async () => LEVELS[await LocalAuthentication.getEnrolledLevelAsync()] ?? 'none',
  async authenticate(promptMessage) {
    const result = await LocalAuthentication.authenticateAsync({
      promptMessage,
      cancelLabel: 'Cancel',
      // Face ID / Touch ID / fingerprint, or the device passcode as the system offers it.
      disableDeviceFallback: false,
      biometricsSecurityLevel: 'strong',
      requireConfirmation: true,
    })
    return { success: result.success }
  },
  foreground: () => AppState.currentState === 'active',
}

export const platformHaptics: HapticPorts = {
  selection: () => Haptics.selectionAsync(),
  impact: (style) =>
    Haptics.impactAsync(
      style === 'light' ? Haptics.ImpactFeedbackStyle.Light : Haptics.ImpactFeedbackStyle.Medium,
    ),
  notification: (type) =>
    Haptics.notificationAsync(
      type === 'success'
        ? Haptics.NotificationFeedbackType.Success
        : type === 'warning'
          ? Haptics.NotificationFeedbackType.Warning
          : Haptics.NotificationFeedbackType.Error,
    ),
}

/** The label in Control's device list. */
export const platformClientLabel =
  Platform.OS === 'ios'
    ? Platform.isPad
      ? 'Phosphor on iPad'
      : 'Phosphor on iPhone'
    : 'Phosphor on Android'
