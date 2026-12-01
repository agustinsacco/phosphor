import { StatusBar } from 'expo-status-bar'
import { setBackgroundColorAsync } from 'expo-system-ui'
import { useEffect } from 'react'
import { View } from 'react-native'

// Mirror --px-bg, --px-text and --px-bg-secondary for native loading and recovery.
export const REALM_CHROME = {
  dark: { background: '#1e1c18', text: '#ece7db', action: '#26231e' },
  light: { background: '#f7f7f8', text: '#26262a', action: '#efeff1' },
}
export type RealmTheme = keyof typeof REALM_CHROME

export function RealmStatusBar({ theme }: { theme: RealmTheme }) {
  const { background } = REALM_CHROME[theme]
  useEffect(() => {
    void setBackgroundColorAsync(background).catch(() => undefined)
  }, [background])
  return <StatusBar style={theme === 'dark' ? 'light' : 'dark'} />
}

export function RealmStarting({ theme = 'dark' }: { theme?: RealmTheme }) {
  return (
    <View style={{ flex: 1, backgroundColor: REALM_CHROME[theme].background }}>
      <RealmStatusBar theme={theme} />
    </View>
  )
}
