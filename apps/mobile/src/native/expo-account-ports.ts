import { requireNativeModule } from 'expo'
import Constants from 'expo-constants'
import * as Crypto from 'expo-crypto'
import * as SecureStore from 'expo-secure-store'
import * as WebBrowser from 'expo-web-browser'
import { AUTH_CALLBACK, parseNativeConfig, type NativeConfig } from './config'
import type { RandomSource } from './identity-crypto'
import { createNativeSocketOpener, type PhosphorSocketModule } from './native-socket'
import type { SecureKeyValue } from './session-vault'
import type { AuthSessionResult } from './sign-in'

/** `app.json` `expo.extra.phosphor`, validated; null means this build is not configured. */
export function nativeConfig(): NativeConfig | null {
  return parseNativeConfig(Constants.expoConfig?.extra)
}

export const platformRandom: RandomSource = {
  getRandomValues: (bytes) => Crypto.getRandomValues(bytes),
  randomUUID: () => Crypto.randomUUID(),
}

/**
 * iOS: Keychain, this device only (never in backups or iCloud Keychain), readable
 * only while unlocked: nothing reads the token from the lock screen. Android:
 * a Keystore-wrapped key; the config plugin excludes the store from backups.
 */
const STORE_OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
}
export const platformSecureStore: SecureKeyValue = {
  getItem: (key) => SecureStore.getItemAsync(key, STORE_OPTIONS),
  setItem: (key, value) => SecureStore.setItemAsync(key, value, STORE_OPTIONS),
  deleteItem: (key) => SecureStore.deleteItemAsync(key, STORE_OPTIONS),
}

/** ASWebAuthenticationSession (iOS) or a Custom Tab (Android): the system browser. */
export async function openSystemAuthSession(url: string): Promise<AuthSessionResult> {
  // Expo matches by prefix. Match the callback path, not the order of its query.
  // runSignIn still requires this transaction's exact state before exchanging the code.
  const result = await WebBrowser.openAuthSessionAsync(url, `${AUTH_CALLBACK}?`, {
    // Shares the browser's GitHub session so a signed-in person is not asked again.
    preferEphemeralSession: false,
    showInRecents: false,
  })
  return result.type === 'success' ? { type: 'success', url: result.url } : { type: result.type }
}

export function dismissSystemAuthSession(): void {
  try {
    WebBrowser.dismissAuthSession()
  } catch {
    // Android has no dismiss; the Custom Tab closes on its own.
  }
}

let opener: ((url: string) => ReturnType<ReturnType<typeof createNativeSocketOpener>>) | null = null
/** The Origin-free Host socket (modules/phosphor-socket). */
export function openPlatformSocket(url: string) {
  opener ??= createNativeSocketOpener(requireNativeModule<PhosphorSocketModule>('PhosphorSocket'))
  return opener(url)
}
