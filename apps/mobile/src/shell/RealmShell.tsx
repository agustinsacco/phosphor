import { MOBILE_BRIDGE_UPDATE, type RealmToNative } from '@phosphor/shared/mobile-bridge'
import { useEffect, useRef, useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { RealmHost, type RealmHostHandle } from '../bridge/RealmHost'
import type { Broker, RealmEndpoint } from './realm-types'

type Failure = 'update' | 'unavailable' | 'stopped'
const FAILURE_TEXT: Record<Failure, string> = {
  update: MOBILE_BRIDGE_UPDATE,
  unavailable: 'This phone can’t show Phosphor’s screens.',
  stopped: 'Phosphor’s screens stopped.',
}

/** One realm document's endpoint: what the view receives fans out to the broker's listeners. */
function createEndpoint(view: { current: RealmHostHandle | null }) {
  const listeners = new Set<(message: RealmToNative) => void>()
  const endpoint: RealmEndpoint = {
    send(message) {
      // An unusable endpoint answers false; the broker's own fencing decides what that means.
      view.current?.send(message).catch(() => false)
    },
    onMessage(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
  return { endpoint, receive: (message: RealmToNative) => listeners.forEach((l) => l(message)) }
}

/**
 * The packaged WebView realm, full screen, connected to the broker for one document at a time.
 * A stopped or unavailable realm shows a recovery view; Reload mounts a new document.
 */
export function RealmShell({ broker }: { broker: Broker }) {
  const [document, setDocument] = useState(0)
  const [failure, setFailure] = useState<Failure>()
  const view = useRef<RealmHostHandle>(null)
  const wire = useRef<ReturnType<typeof createEndpoint>>(undefined)
  // A stopped document disconnects at once, so the broker settles what it had in flight.
  useEffect(() => {
    if (failure) return
    const current = createEndpoint(view)
    wire.current = current
    return broker.connect(current.endpoint)
  }, [broker, document, failure])

  if (failure)
    return (
      <View style={styles.screen}>
        <Text accessibilityRole="alert">{FAILURE_TEXT[failure]}</Text>
        {failure === 'stopped' && (
          <Pressable
            accessibilityRole="button"
            style={styles.button}
            onPress={() => {
              setFailure(undefined)
              setDocument((n) => n + 1)
            }}
          >
            <Text>Reload</Text>
          </Pressable>
        )}
      </View>
    )
  return (
    <RealmHost
      key={document}
      ref={view}
      style={styles.realm}
      // The view itself matches a Back reply to the request it sent (seq, document, epoch).
      onMessage={(message) => {
        wire.current?.receive(message)
        return true
      }}
      onWireError={(reason) => {
        if (reason === 'version') setFailure('update')
      }}
      onState={(state) => {
        if (state === 'unavailable') setFailure('unavailable')
        else if (state !== 'loading') setFailure('stopped')
      }}
      onBackRequest={() => broker.back?.()}
    />
  )
}

const styles = StyleSheet.create({
  realm: { flex: 1 },
  screen: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 24 },
  button: { paddingHorizontal: 16, paddingVertical: 10 },
})
