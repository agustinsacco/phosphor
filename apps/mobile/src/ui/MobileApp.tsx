import { useEffect, useState, useSyncExternalStore, useRef } from 'react'
import { ActivityIndicator, Linking, Text, View } from 'react-native'
import {
  createNativeRuntime,
  SignInScreen,
  useNativeAccount,
  listenForLaneTaps,
  laneLink,
  type NativeRuntimeHandle,
  type NativeRuntime,
} from '../native'
import { navigationHint } from '../app-client/links'
import { openSession, type Session } from '../app-client/session'
import { LiveShell } from '../app-client/LiveShell'
import { Button } from './actions'
import { s } from './primitives'

/** A missing build configuration fails closed; sample data is never an entry state. */
export default function MobileApp() {
  const [handle, set] = useState<NativeRuntimeHandle>()
  useEffect(() => {
    const h = createNativeRuntime()
    set(h)
    if (h.configured) {
      void h.runtime.account.restore()
      return () => h.dispose()
    }
  }, [])
  if (!handle) return <ActivityIndicator />
  return handle.configured ? <Account runtime={handle.runtime} /> : <SignInScreen account={null} />
}
function Account({ runtime }: { runtime: NativeRuntime }) {
  const state = useNativeAccount(runtime.account),
    initial = useRef(true)
  const [link, setLink] = useState<{
    scope: ReturnType<NativeRuntime['scope']>
    hint: ReturnType<typeof navigationHint>
  }>()
  useEffect(() => {
    if (state.status === 'signed-out' || state.status === 'signing-in') {
      initial.current = false
      setLink(undefined)
    }
  }, [state.status])
  useEffect(() => {
    if (state.status !== 'signed-in') return
    const scope = runtime.scope()
    let live = true,
      received = false
    const open = (url: string) => {
      const hint = navigationHint(url)
      if (live && scope.current() && hint) {
        received = true
        setLink({ scope, hint })
      }
    }
    const listener = Linking.addEventListener('url', ({ url }) => open(url))
    if (initial.current) {
      initial.current = false
      void Linking.getInitialURL().then(
        (url) => {
          if (url && !received) open(url)
        },
        () => {},
      )
    }
    const stop = runtime.config.nativePush
      ? listenForLaneTaps((t) => open(laneLink(t.hostId, t.laneId)))
      : undefined
    return () => {
      live = false
      listener.remove()
      stop?.()
    }
  }, [runtime, state.status, state.status === 'signed-in' ? state.sessionId : null])
  if (state.status !== 'signed-in') return <SignInScreen account={runtime.account} />
  return (
    <SignedIn
      key={JSON.stringify([state.user.id, state.sessionId])}
      runtime={runtime}
      hint={link?.scope.current() ? link.hint : null}
    />
  )
}
type Hint = ReturnType<typeof navigationHint>
function SignedIn({ runtime, hint }: { runtime: NativeRuntime; hint: Hint }) {
  const [session, set] = useState<Session>()
  useEffect(() => {
    const owner = openSession(runtime)
    set(owner)
    return owner.dispose
  }, [runtime])
  return session ? (
    <Directory session={session} runtime={runtime} hint={hint} />
  ) : (
    <ActivityIndicator />
  )
}
function Directory({
  session,
  runtime,
  hint,
}: {
  session: Session
  runtime: NativeRuntime
  hint: Hint
}) {
  const state = useSyncExternalStore(session.subscribe, session.snapshot)
  if (!state.client || !state.clientId)
    return (
      <View style={s.page}>
        <Text style={s.title}>Your machines</Text>
        <Text accessibilityLiveRegion="polite" style={s.secondary}>
          {state.message}
        </Text>
        <Button title="Refresh machines" onPress={() => void session.refresh().catch(() => {})} />
        <Button
          title="Sign out"
          onPress={() => {
            if (session.scope.current()) void runtime.account.signOut()
          }}
        />
      </View>
    )
  return (
    <LiveShell
      key={JSON.stringify([state.clientId, state.enrollmentRevision])}
      runtime={runtime}
      session={session}
      hint={hint}
      message={state.message}
      clientId={state.clientId}
      revision={state.refreshRevision}
      client={state.client}
    />
  )
}
