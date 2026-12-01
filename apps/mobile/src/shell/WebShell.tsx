import { BIOMETRIC_ENROLLMENT_REQUIRED } from '@phosphor/shared/mobile-bridge'
import { useEffect, useState } from 'react'
import { Alert, Linking, Platform } from 'react-native'
import type { Broker } from '../bridge/broker'
import { createNativeRuntime, listenForAttentionTaps, type NativeRuntime } from '../native'
import { ReviewModal } from '../native/approvals/ReviewModal'
import { createReviewSheets, type ReviewSheets } from '../native/approvals/review-sheets'
import { composeWebShell, linkTarget } from './compose'
import { expoDevicePorts, openBrokerStorage, openOwnerMarker } from './expo-ports'
import { RealmStarting } from './realm-chrome'
import { RealmShell } from './RealmShell'

/** Unconfigured: there is no account, so nothing ever dials. */
const NO_SOCKET = () =>
  Promise.reject(new Error('This build is missing its Phosphor configuration.'))

/** Resolves once the vault restore settled; a launch link never waits for a later sign-in. */
function restored(runtime: NativeRuntime): Promise<void> {
  return new Promise((resolve) => {
    if (runtime.account.state().status !== 'restoring') return resolve()
    const off = runtime.account.subscribe(() => {
      if (runtime.account.state().status === 'restoring') return
      off()
      resolve()
    })
  })
}

/** Link and push taps go to the broker, bound to the owner signed in when they arrive. */
function bindRealmLinks(broker: Broker, runtime: NativeRuntime): () => void {
  let alive = true
  const open = (url: string | null | undefined) => {
    const target = url ? linkTarget(url) : null
    const owner = runtime.account.session()?.ownerId
    if (alive && target && owner) broker.openLink(target, owner)
  }
  const links = Linking.addEventListener('url', ({ url }) => open(url))
  Linking.getInitialURL()
    .then(async (url) => {
      await restored(runtime)
      open(url)
    })
    .catch(() => undefined)
  const taps = runtime.config.nativePush
    ? listenForAttentionTaps(() => {
        const owner = runtime.account.session()?.ownerId
        if (alive && owner) broker.openLink({ to: 'home' }, owner)
      })
    : undefined
  return () => {
    alive = false
    links.remove()
    taps?.()
  }
}

/**
 * The app's one shell: the shared compact shell in the packaged WebView realm. Native code keeps
 * the account, Control, Host sessions and approvals (createNativeRuntime → APPROVALS' reviewer
 * and the ops guard → createBroker); the realm gets only the broker's admitted channels.
 */
export function WebShell() {
  const [shell, setShell] = useState<{ broker: Broker; sheets: ReviewSheets }>()
  useEffect(() => {
    const handle = createNativeRuntime()
    const runtime = handle.configured ? handle.runtime : null
    const sheets = createReviewSheets()
    const broker = composeWebShell(runtime, {
      platform: Platform.OS === 'ios' ? 'darwin' : 'linux',
      // The runtime's own opener: native/index.ts is the one composition root.
      socket: runtime?.socket ?? NO_SOCKET,
      storage: openBrokerStorage(),
      ownerMarker: openOwnerMarker(),
      device: expoDevicePorts,
      ui: {
        ...sheets.ui,
        enrollmentRequired: () =>
          Alert.alert('Biometric enrollment required', BIOMETRIC_ENROLLMENT_REQUIRED),
      },
    })
    const unbind = runtime ? bindRealmLinks(broker, runtime) : () => {}
    setShell({ broker, sheets })
    return () => {
      unbind()
      broker.dispose()
      if (handle.configured) handle.dispose()
    }
  }, [])
  if (!shell) return <RealmStarting />
  return (
    <>
      <RealmShell broker={shell.broker} />
      <ReviewModal sheets={shell.sheets} />
    </>
  )
}
