import { createRoot } from 'react-dom/client'
import { MOBILE_BRIDGE_UPDATE } from '@phosphor/shared/mobile-bridge'
import { realmBack } from './src/back'
import { leaveInsetsToNative } from './src/insets'
import { reportRealmTheme } from './src/realm-theme'
import { nativeRelay } from './src/relay'
import { createRealmStub } from './src/stub'
import { connectRealmWire } from './src/wire'
import '@phosphor/client-ui/styles/index.css'

const START_FAILED = 'Phosphor couldn’t start. Reload this screen to try again.'

/** Until the shared shell loads, nothing is open for Back to close. */
let dismissTopLayer = () => false
let showStartup: ((error?: string) => void) | undefined

/**
 * Revoked: the native app unmounts this document, deletes the WebView's storage and loads the
 * next one. Until then the page drops what it can reach and stays put (no navigation, so no
 * second document starts under the old storage).
 */
function forgetOwner() {
  localStorage.clear()
  sessionStorage.clear()
}

async function boot(): Promise<void> {
  const relay = nativeRelay()
  if (!relay) throw new Error('No native relay')
  if (relay.nativeInsets) leaveInsetsToNative()
  const stub = createRealmStub(connectRealmWire(relay), {
    back: () => realmBack(() => dismissTopLayer()),
    authorityChanged: forgetOwner,
    platform: /iPhone|iPad|Macintosh/.test(navigator.userAgent) ? 'darwin' : 'linux',
  })
  // The forwarding surface exists before any shared UI module is evaluated.
  window.phosphor = stub.api
  // The shell's chunks load while the broker answers ready.
  const shell = Promise.all([
    import('@phosphor/client-ui/compact'),
    import('@phosphor/client-ui/platform'),
  ])
  shell.catch(() => {})
  const { LoadingScreen, TooltipProvider, applyTheme, resolveTheme } =
    await import('@phosphor/client-ui/bootstrap')
  const prefs = await stub.api.invoke('app:getPrefs')
  applyTheme(resolveTheme(prefs.theme))
  reportRealmTheme(relay)
  const root = createRoot(document.getElementById('root')!)
  showStartup = (error) =>
    root.render(
      <TooltipProvider>
        <LoadingScreen
          message="Checking your session…"
          error={error}
          onRetry={() => location.reload()}
        />
      </TooltipProvider>,
    )
  showStartup()
  await stub.ready
  const [compact, { EXPO_PLATFORM, EXPO_WIDE_PLATFORM }] = await shell
  dismissTopLayer = compact.dismissTopLayer
  // The shell's own hydration takes the read the startup screen just made.
  stub.reuseNext('app:getPrefs', prefs)
  // No service worker and no Notification: the native app owns installation and push.
  const { CompactApp } = compact
  root.render(<CompactApp platforms={{ compact: EXPO_PLATFORM, wide: EXPO_WIDE_PLATFORM }} />)
  // A stop after mount replaces the shell with a reload; nothing pending is replayed.
  stub.onStopped((message) => showStartup?.(message))
}

void boot().catch((error: unknown) => {
  const message =
    error instanceof Error && error.message === MOBILE_BRIDGE_UPDATE
      ? MOBILE_BRIDGE_UPDATE
      : START_FAILED
  if (showStartup) {
    showStartup(message)
    return
  }
  // The shared chunk may be what failed. Keep an asset-free retry on the first-paint surface.
  const content = document.createElement('main')
  content.className = 'startup-screen startup-content'
  const status = document.createElement('p')
  status.setAttribute('role', 'alert')
  status.className = 'startup-message'
  status.textContent = message
  const retry = document.createElement('button')
  retry.className = 'startup-action'
  retry.textContent = 'Try again'
  retry.addEventListener('click', () => location.reload())
  content.append(status, retry)
  document.getElementById('root')!.replaceChildren(content)
})
