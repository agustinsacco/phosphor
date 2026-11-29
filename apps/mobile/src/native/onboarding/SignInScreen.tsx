import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { ink, s } from '../../ui/primitives'
import type { NativeAccount } from '../account'
import { useNativeAccount } from './useNativeAccount'

/**
 * Sign-in for a signed-out phone: one button that opens GitHub in the system
 * browser. Restoring and signing-in show progress; a failed attempt shows why.
 * Nothing here handles a password or token.
 */
export function SignInScreen({
  account,
}: {
  account: Pick<NativeAccount, 'state' | 'subscribe' | 'signIn' | 'cancelSignIn'> | null
}) {
  const state = useNativeAccount(account ?? UNCONFIGURED)
  const busy = state.status === 'restoring' || state.status === 'signing-in'
  return (
    <SafeAreaView style={styles.screen}>
      <View style={styles.body}>
        <Text style={s.title}>Phosphor</Text>
        <Text style={styles.lede}>
          Sign in with the GitHub account you use on your Mac to reach your machines.
        </Text>
        {!account ? (
          <Text style={styles.error}>This build has no sign-in configuration.</Text>
        ) : state.status === 'signed-out' && state.message ? (
          <Text style={styles.error}>{state.message}</Text>
        ) : null}
      </View>
      <View style={styles.actions}>
        {busy ? <ActivityIndicator color={ink.amber} /> : null}
        {account && state.status === 'signing-in' ? (
          <Pressable
            accessibilityRole="button"
            onPress={account.cancelSignIn}
            style={styles.secondary}
          >
            <Text style={styles.secondaryText}>Cancel</Text>
          </Pressable>
        ) : null}
        {account && state.status === 'signed-out' ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => void account.signIn()}
            style={({ pressed }) => [styles.primary, pressed && styles.pressed]}
          >
            <Text style={styles.primaryText}>Sign in with GitHub</Text>
          </Pressable>
        ) : null}
      </View>
    </SafeAreaView>
  )
}

// A stable snapshot: useSyncExternalStore re-renders forever on a fresh object.
const SIGNED_OUT = { status: 'signed-out' } as const
const UNCONFIGURED = { state: () => SIGNED_OUT, subscribe: () => () => {} }

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: ink.bg, padding: 24, justifyContent: 'space-between' },
  body: { gap: 12, paddingTop: 48 },
  lede: { color: ink.secondary, fontSize: 15, lineHeight: 21 },
  error: { color: ink.danger, fontSize: 14, lineHeight: 20 },
  actions: { gap: 12, alignItems: 'stretch' },
  primary: {
    backgroundColor: ink.amber,
    borderRadius: 8,
    paddingVertical: 14,
    alignItems: 'center',
  },
  pressed: { opacity: 0.8 },
  primaryText: { color: ink.dark, fontSize: 16, fontWeight: '600' },
  secondary: { paddingVertical: 12, alignItems: 'center' },
  secondaryText: { color: ink.secondary, fontSize: 15 },
})
