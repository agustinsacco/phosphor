import { StyleSheet, Text, View } from 'react-native'

/**
 * `shell: 'web'` before the broker is composed here (createNativeRuntime → createBroker →
 * RealmShell). Until then it says so instead of mounting a realm nothing serves.
 */
export function WebShell() {
  return (
    <View style={styles.screen}>
      <Text accessibilityRole="header" style={styles.title}>
        Phosphor
      </Text>
      <Text>This build’s phone shell isn’t available yet.</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 8, padding: 24 },
  title: { fontSize: 20, fontWeight: '600' },
})
