import { nativeConfig } from '../src/native/expo-account-ports'
import { REALM_CHROME } from '../src/shell/realm-chrome'
import { Stack } from 'expo-router'
import { StatusBar } from 'expo-status-bar'

// Expo Router's root (ExpoRoot) already mounts the app's one SafeAreaProvider,
// so this layout must not add a second. Screens read insets with
// useSafeAreaInsets() / SafeAreaView from react-native-safe-area-context.
export default function RootLayout() {
  const web = nativeConfig()?.shell === 'web'
  return (
    <>
      {!web && <StatusBar style="auto" />}
      <Stack
        screenOptions={{
          headerShown: false,
          ...(web && { contentStyle: { backgroundColor: REALM_CHROME.dark.background } }),
        }}
      />
    </>
  )
}
