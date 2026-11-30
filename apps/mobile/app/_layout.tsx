import { REALM_CHROME } from '../src/shell/realm-chrome'
import { Stack } from 'expo-router'

// Expo Router's root (ExpoRoot) already mounts the app's one SafeAreaProvider,
// so this layout must not add a second. The realm's native chrome
// (src/shell/realm-chrome.tsx) owns the status bar.
export default function RootLayout() {
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: REALM_CHROME.dark.background },
      }}
    />
  )
}
