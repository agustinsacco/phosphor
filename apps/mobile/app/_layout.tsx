import { Stack } from 'expo-router'
import { StatusBar } from 'expo-status-bar'

// Expo Router's root (ExpoRoot) already mounts the app's one SafeAreaProvider,
// so this layout must not add a second. Screens read insets with
// useSafeAreaInsets() / SafeAreaView from react-native-safe-area-context.
export default function RootLayout() {
  return (
    <>
      <StatusBar style="auto" />
      <Stack screenOptions={{ headerShown: false }} />
    </>
  )
}
