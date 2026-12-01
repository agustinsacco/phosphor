import { MOBILE_BRIDGE_UPDATE, type RealmToNative } from '@phosphor/shared/mobile-bridge'
import { useEffect, useRef, useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { clearRealmStorage, RealmHost, type RealmHostHandle } from '../bridge/RealmHost'
import { RealmStarting, RealmStatusBar, REALM_CHROME, type RealmTheme } from './realm-chrome'
import type { Broker, RealmEndpoint } from '../bridge/broker'

/** What the shell needs of the broker (`createBroker`). */
export type RealmBroker = Pick<Broker, 'connect' | 'backRequest'>

type Failure = 'update' | 'unavailable' | 'stopped' | 'uncleared'
const FAILURE_TEXT: Record<Failure, string> = {
  update: MOBILE_BRIDGE_UPDATE,
  unavailable: 'This phone can’t show Phosphor’s screens.',
  stopped: 'Phosphor’s screens stopped.',
  uncleared:
    'Phosphor couldn’t clear the previous account’s data. Close Phosphor and open it again.',
}

/** What a document's endpoint asks of the shell that mounted it. */
interface ShellControls {
  view: { current: RealmHostHandle | null }
  stopped(): void
  clearStorage(): Promise<void>
  reload(): void
}

/**
 * One realm document's endpoint. Once `close` runs (the document went away) it reaches no view:
 * a late send from the broker can never land in the next document.
 */
function createEndpoint(shell: ShellControls) {
  const handlers = new Set<(message: RealmToNative) => boolean>()
  const starts = new Set<() => void>()
  let open = true
  const deliver = (sending: Promise<boolean> | undefined) => {
    void (sending ?? Promise.resolve(false)).then(
      (sent) => {
        if (!sent && open) shell.stopped()
      },
      () => {
        if (open) shell.stopped()
      },
    )
  }
  const endpoint: RealmEndpoint = {
    send(message) {
      if (open) deliver(shell.view.current?.send(message))
    },
    post(text) {
      if (open) deliver(shell.view.current?.post(text))
    },
    onMessage(handler) {
      handlers.add(handler)
      return () => handlers.delete(handler)
    },
    onDocumentStart(listener) {
      starts.add(listener)
      return () => starts.delete(listener)
    },
    clearStorage: () => shell.clearStorage(),
    reload: () => shell.reload(),
  }
  /** Whether any broker handler admitted the message (RealmHost's rule for Back replies). */
  function receive(message: RealmToNative) {
    let admitted = false
    for (const handler of handlers) if (handler(message)) admitted = true
    return open && admitted
  }
  /** The native view began a top-level document (load start, reload, renderer restart). */
  function started() {
    if (open) for (const listener of starts) listener()
  }
  return { endpoint, receive, started, close: () => (open = false) }
}

/**
 * The packaged WebView realm, full screen, connected to the broker for one document at a time.
 * An owner change clears the page storage with no view mounted, then reloads; a failed clear
 * keeps every document closed until the app restarts. A stopped realm offers Reload.
 */
export function RealmShell({ broker }: { broker: RealmBroker }) {
  const [document, setDocument] = useState(0)
  const [theme, setTheme] = useState<RealmTheme>('dark')
  const [failure, setFailure] = useState<Failure>()
  // No view while the store is cleared, until the broker asks for the next document.
  const [held, setHeld] = useState(false)
  const uncleared = useRef(false)
  // Resolved once the held state has committed: the old view is unmounted by then.
  const onHeld = useRef<(() => void)[]>([])
  const view = useRef<RealmHostHandle>(null)
  const wire = useRef<ReturnType<typeof createEndpoint>>(undefined)
  const controls = useRef<ShellControls>(undefined)
  controls.current = {
    view,
    stopped: () => setFailure((current) => current ?? 'stopped'),
    async clearStorage() {
      await new Promise<void>((resolve) => {
        onHeld.current.push(resolve)
        setHeld(true)
      })
      try {
        await clearRealmStorage()
      } catch (error) {
        uncleared.current = true
        setFailure('uncleared')
        throw error
      }
    },
    reload() {
      if (uncleared.current) return
      setHeld(false)
      setFailure(undefined)
      setDocument((n) => n + 1)
    },
  }
  useEffect(() => {
    if (held) for (const resolve of onHeld.current.splice(0)) resolve()
  }, [held])
  useRealmEndpoint({ broker, document, failure, held, wire, controls, view })

  if (failure)
    return (
      <RealmFailure theme={theme} failure={failure} reload={() => controls.current!.reload()} />
    )
  if (held) return <RealmStarting theme={theme} />
  return (
    <>
      <RealmStatusBar theme={theme} />
      <RealmHost
        key={document}
        ref={view}
        style={styles.realm}
        // The view matches an admitted Back reply to the request it sent (seq, document, epoch).
        onMessage={(message) => wire.current?.receive(message) ?? false}
        onWireError={(reason) => {
          if (reason === 'version') setFailure('update')
        }}
        onState={(state) => {
          if (state === 'loading') wire.current?.started()
          else if (state === 'unavailable') setFailure('unavailable')
          else setFailure('stopped')
        }}
        onBackRequest={() => broker.backRequest()}
        onTheme={setTheme}
      />
    </>
  )
}

function useRealmEndpoint({
  broker,
  document,
  failure,
  held,
  wire,
  controls,
  view,
}: {
  broker: RealmBroker
  document: number
  failure: Failure | undefined
  held: boolean
  wire: React.RefObject<ReturnType<typeof createEndpoint> | undefined>
  controls: React.RefObject<ShellControls | undefined>
  view: React.RefObject<RealmHostHandle | null>
}) {
  // A stopped or held document disconnects at once, so the broker settles what it had in flight.
  useEffect(() => {
    if (failure || held) return
    const current = createEndpoint({
      view,
      stopped: () => controls.current!.stopped(),
      clearStorage: () => controls.current!.clearStorage(),
      reload: () => controls.current!.reload(),
    })
    wire.current = current
    const disconnect = broker.connect(current.endpoint)
    return () => {
      current.close()
      disconnect()
    }
  }, [broker, controls, document, failure, held, view, wire])
}

function RealmFailure({
  failure,
  reload,
  theme,
}: {
  failure: Failure
  reload(): void
  theme: RealmTheme
}) {
  const palette = REALM_CHROME[theme]
  return (
    <View style={[styles.screen, { backgroundColor: palette.background }]}>
      <RealmStatusBar theme={theme} />
      <Text style={{ color: palette.text }} accessibilityRole="alert">
        {FAILURE_TEXT[failure]}
      </Text>
      {failure === 'stopped' && (
        <Pressable
          accessibilityRole="button"
          style={[styles.button, { backgroundColor: palette.action }]}
          onPress={reload}
        >
          <Text style={{ color: palette.text }}>Reload</Text>
        </Pressable>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  realm: { flex: 1 },
  screen: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 24 },
  button: {
    minHeight: 48,
    minWidth: 48,
    justifyContent: 'center',
    paddingHorizontal: 20,
    borderRadius: 8,
  },
})
