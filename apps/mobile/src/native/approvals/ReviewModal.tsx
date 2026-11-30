import { useSyncExternalStore } from 'react'
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import type { ReviewSheets } from './review-sheets'

// The review's own dark palette: drawn natively, so the page can never restyle it.
const ink = {
  surface: '#2a2721',
  raised: '#322e27',
  border: '#3a352c',
  text: '#ece7db',
  secondary: '#aca496',
  amber: '#eca03d',
  danger: '#dd7663',
} as const

/**
 * The native review: a system modal above the WebView, so the realm can neither draw over it
 * nor answer it. One row per choice in the request's own words, then Cancel; any number of
 * options fits on both OSes. Back and a tap outside the card cancel.
 */
export function ReviewModal({ sheets }: { sheets: ReviewSheets }) {
  const open = useSyncExternalStore(sheets.subscribe, sheets.current)
  const cancel = () => open?.answer('cancel')
  return (
    <Modal visible={open !== null} transparent animationType="fade" onRequestClose={cancel}>
      <View style={styles.scrim}>
        <Pressable style={StyleSheet.absoluteFill} onPress={cancel} accessible={false} />
        {open && (
          <View style={styles.card} accessibilityViewIsModal>
            <Text style={styles.title} accessibilityRole="header">
              {open.sheet.title}
            </Text>
            <ScrollView style={styles.body}>
              <Text style={styles.message}>{open.sheet.message}</Text>
            </ScrollView>
            <ScrollView style={styles.choices}>
              {open.sheet.choices.map((choice, index) => (
                <Pressable
                  key={`${index}:${choice.label}`}
                  accessibilityRole="button"
                  accessibilityLabel={choice.label}
                  onPress={() => open.answer(index)}
                  style={({ pressed }) => [styles.row, pressed && styles.pressed]}
                >
                  <Text
                    style={[styles.choice, choice.tone === 'deny' && styles.deny]}
                    numberOfLines={3}
                  >
                    {choice.label}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Cancel"
              onPress={cancel}
              style={({ pressed }) => [styles.row, pressed && styles.pressed]}
            >
              <Text style={styles.cancel}>Cancel</Text>
            </Pressable>
          </View>
        )}
      </View>
    </Modal>
  )
}

const styles = StyleSheet.create({
  scrim: {
    flex: 1,
    justifyContent: 'center',
    padding: 24,
    backgroundColor: 'rgba(0,0,0,.55)',
  },
  card: {
    maxHeight: '85%',
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: ink.border,
    backgroundColor: ink.surface,
    paddingTop: 16,
  },
  title: { color: ink.text, fontSize: 17, fontWeight: '600', paddingHorizontal: 16 },
  body: { flexGrow: 0, maxHeight: 240, marginTop: 8, paddingHorizontal: 16 },
  message: { color: ink.secondary, fontSize: 14, lineHeight: 20, paddingBottom: 12 },
  choices: { flexGrow: 0 },
  row: {
    minHeight: 48,
    justifyContent: 'center',
    paddingHorizontal: 16,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: ink.border,
  },
  pressed: { backgroundColor: ink.raised },
  choice: { color: ink.amber, fontSize: 16, fontWeight: '600' },
  deny: { color: ink.danger },
  cancel: { color: ink.secondary, fontSize: 16 },
})
