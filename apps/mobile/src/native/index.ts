/**
 * The production native composition: account, Control, verified Host transport
 * ports and device features, bound to Expo's native modules. The UI imports this
 * entry only; everything below it is either pure (tested under Vitest) or a thin
 * adapter over one native module.
 */
import { fetch as expoFetch } from 'expo/fetch'
import {
  dismissSystemAuthSession,
  nativeConfig,
  openPlatformSocket,
  openSystemAuthSession,
  platformRandom,
  platformSecureStore,
} from './expo-account-ports'
import {
  appStateSignal,
  networkSignal,
  platformClientLabel,
  platformHaptics,
  platformLocalAuth,
} from './expo-device-ports'
import { platformLiveActivity } from './expo-live-activity'
import { platformPush } from './expo-push-ports'
import { createNativeLifecycle } from './lifecycle'
import { composeNativeRuntime, type NativeRuntime } from './runtime'

export type { NativeAccountState } from './account'
export type { ApprovalResult } from './approval'
export type { ControlFailureCode, ControlResult } from './control-client'
export type { HapticEvent } from './haptics'
export type { LaneActivityProps } from './live-activity'
export type { NativePushTarget, PushOptIn } from './push'
export type { NativeRuntime } from './runtime'
export { laneLink, nativeIntentPath, parseNativeLink, type NativeLink } from './deep-links'
export { listenForAttentionTaps } from './expo-push-ports'
export { SignInScreen } from './onboarding/SignInScreen'
export { useNativeAccount } from './onboarding/useNativeAccount'

export type NativeRuntimeHandle =
  | { configured: true; runtime: NativeRuntime; dispose(): void }
  /** `app.json` `expo.extra.phosphor` is missing or invalid in this build. */
  | { configured: false }

/** Create once per process (for example in the root layout) and dispose on unmount. */
export function createNativeRuntime(): NativeRuntimeHandle {
  const config = nativeConfig()
  if (!config) return { configured: false }
  const connected = networkSignal()
  const lifecycle = createNativeLifecycle({ appState: appStateSignal, connected })
  const runtime = composeNativeRuntime({
    config,
    fetch: expoFetch,
    random: platformRandom,
    secureStore: platformSecureStore,
    openAuthSession: openSystemAuthSession,
    dismissAuthSession: dismissSystemAuthSession,
    socket: openPlatformSocket,
    lifecycle,
    localAuth: platformLocalAuth,
    haptics: platformHaptics,
    push: platformPush,
    liveActivity: platformLiveActivity,
    clientLabel: platformClientLabel,
    now: () => Date.now(),
  })
  return {
    configured: true,
    runtime,
    dispose() {
      runtime.laneActivity.end()
      lifecycle.dispose()
      connected.dispose()
    },
  }
}
