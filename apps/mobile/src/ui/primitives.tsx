import type React from 'react'
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native'

export const ink = {
  bg: '#1e1c18',
  sidebar: '#15130f',
  surface: '#2a2721',
  raised: '#322e27',
  chip: 'rgba(236,231,219,.11)',
  border: '#3a352c',
  rim: '#4b453a',
  text: '#ece7db',
  secondary: '#aca496',
  muted: '#7c766a',
  amber: '#eca03d',
  soft: '#3d3220',
  dark: '#241503',
  green: '#7fbe88',
  warning: '#d8ab52',
  danger: '#dd7663',
  user: '#2f2b24',
  code: '#24211c',
} as const
export const mono = Platform.select({ ios: 'Menlo', default: 'monospace' })
export const s = StyleSheet.create({
  flex: { flex: 1, minWidth: 0, minHeight: 0 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  body: { color: ink.text, fontSize: 14 },
  secondary: { color: ink.secondary, fontSize: 13 },
  title: { color: ink.text, fontSize: 24, fontWeight: '700', letterSpacing: -0.48 },
  label: {
    color: ink.secondary,
    fontFamily: mono,
    fontWeight: '600',
    fontSize: 11,
    letterSpacing: 0.8,
    textTransform: 'uppercase',
    paddingTop: 12,
    paddingBottom: 4,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
    paddingHorizontal: 12,
    paddingTop: 12,
    paddingBottom: 6,
  },
  page: { paddingHorizontal: 12, paddingVertical: 8, gap: 6 },
  listRow: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 8,
    paddingVertical: 6,
  },
  action: {
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
    borderRadius: 8,
    backgroundColor: ink.amber,
  },
  actionText: { fontSize: 14, fontWeight: '600', color: ink.dark },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 32,
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 30,
    borderWidth: 1,
    borderColor: ink.border,
  },
  chipOn: { backgroundColor: ink.soft, borderColor: ink.amber },
  dot: { height: 7, width: 7, borderRadius: 4 },
  entry: {
    color: ink.text,
    backgroundColor: ink.surface,
    borderColor: ink.rim,
    borderWidth: 1,
    borderRadius: 12,
    fontSize: 16,
    textAlignVertical: 'top',
    paddingHorizontal: 12,
    paddingVertical: 8,
    minHeight: 46,
  },
})
export function Tap({
  style,
  children,
  ...props
}: Omit<PressableProps, 'style' | 'children'> & {
  style?: StyleProp<ViewStyle>
  children: React.ReactNode
}) {
  return (
    <Pressable
      accessibilityRole="button"
      {...props}
      style={({ pressed }) => [style, { opacity: props.disabled ? 0.5 : pressed ? 0.72 : 1 }]}
    >
      {children}
    </Pressable>
  )
}
export function Label({ children }: { children: React.ReactNode }) {
  return (
    <Text accessibilityRole="header" style={s.label}>
      {children}
    </Text>
  )
}
export function Heading({ title, context }: { title: string; context?: string }) {
  return (
    <View style={s.header}>
      <Text accessibilityRole="header" style={s.title}>
        {title}
      </Text>
      {context ? <Text style={s.secondary}>{context}</Text> : null}
    </View>
  )
}
export function Choices({
  label,
  options,
  value,
  pick,
}: {
  label: string
  options: readonly { id: string; name: string; dot?: string }[]
  value: string | undefined
  pick: (id: string) => void
}) {
  return (
    <View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        accessibilityLabel={label}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ gap: 8, paddingHorizontal: 12 }}
      >
        {options.map((o) => (
          <Tap
            key={o.id}
            accessibilityLabel={o.name}
            onPress={() => pick(o.id)}
            accessibilityState={{ selected: o.id === value }}
            style={{ minHeight: 44, justifyContent: 'center' }}
          >
            <View style={[s.chip, o.id === value && s.chipOn]}>
              {o.dot && <View style={[s.dot, { backgroundColor: o.dot }]} />}
              <Text style={[s.secondary, o.id === value && { color: ink.text }]}>{o.name}</Text>
            </View>
          </Tap>
        ))}
      </ScrollView>
    </View>
  )
}
