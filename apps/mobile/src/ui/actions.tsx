import { useRef, useState } from 'react'
import { Text, View } from 'react-native'
import { MobileActionError } from './model'
import { ink, s, Tap } from './primitives'

export function failure(error: unknown) {
  return error instanceof MobileActionError
    ? error.message
    : 'Request not confirmed. Check the current state before retrying.'
}
export function useRequest() {
  const lock = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function run(action: () => Promise<void>) {
    if (lock.current) return
    setBusy(true)
    setError('')
    lock.current = true
    try {
      await action()
    } catch (e) {
      setError(failure(e))
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  return { busy, error, run }
}
export function AlertText({ text }: { text?: string }) {
  return text ? (
    <Text accessibilityRole="alert" style={{ color: ink.danger }}>
      {text}
    </Text>
  ) : null
}
export function Button({
  title,
  onPress,
  disabled,
  selected,
}: {
  title: string
  onPress: () => void
  disabled?: boolean
  selected?: boolean
}) {
  return (
    <Tap
      accessibilityLabel={title}
      disabled={disabled}
      accessibilityState={{ disabled: !!disabled, selected }}
      onPress={onPress}
      style={{
        minHeight: 44,
        paddingHorizontal: 10,
        paddingVertical: 6,
        borderRadius: 6,
        backgroundColor: selected ? ink.soft : ink.surface,
        justifyContent: 'center',
        maxWidth: '100%',
      }}
    >
      <Text style={[s.body, selected && { color: ink.amber }]}>{title}</Text>
    </Tap>
  )
}
export function Buttons({ children }: { children: React.ReactNode }) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
      {children}
    </View>
  )
}
export function RequestButton({
  title,
  action,
  confirm,
}: {
  title: string
  action: () => Promise<void>
  confirm?: string
}) {
  const req = useRequest()
  const [armed, setArmed] = useState(false)
  return (
    <View style={{ gap: 4 }}>
      <AlertText text={req.error} />
      {armed && confirm && <Text style={s.secondary}>{confirm}</Text>}
      <Buttons>
        <Button
          title={armed ? `Confirm ${title.toLowerCase()}` : title}
          disabled={req.busy}
          onPress={() => {
            if (confirm && !armed) setArmed(true)
            else
              void req.run(async () => {
                await action()
                setArmed(false)
              })
          }}
        />
        {armed && <Button title="Cancel" disabled={req.busy} onPress={() => setArmed(false)} />}
      </Buttons>
    </View>
  )
}
