import { createRemoteApi, type PreferenceStorage } from '@phosphor/remote-api'
import { browserCrypto, type IdentityCrypto } from '@phosphor/host-client/crypto'
import { openHostSocket } from '@phosphor/host-client/socket'
import type { PhosphorApi } from '@phosphor/shared/ipc'
import type { FrameSocket } from '@phosphor/shared/host-protocol'
import { DIRECTORY_POLL_MS } from '@phosphor/remote-api/hosts'
import { createBrowserControl } from './control'
import {
  attachNotificationClicks,
  createBrowserNotifications,
  navigateNotification,
} from './notifications'
import { createBrowserPush } from './push'
import { browserEffects } from './browser-effects'

/** Lifecycle and invalidation ports contain no account or lane data. */
export interface BrowserLifecycle {
  subscribe(resume: () => void): () => void
}
export interface BrowserInvalidation {
  subscribe(invalidate: () => void): () => void
  publish(): void
  close(): void
}
export interface BrowserApiOptions {
  fetch?: typeof fetch
  /** Full-page navigation for account sign-in. */
  navigate?: (path: string) => void
  /** In-app history navigation for a native notification click. */
  navigateNotification?: (path: string) => void
  /** Reloads the page once a different owner signs in while it is open. */
  reload?: () => void
  openExternal?: (url: string) => void
  storage?: PreferenceStorage | null
  lifecycle?: BrowserLifecycle
  invalidation?: BrowserInvalidation | null
  socket?: (url: string) => Promise<FrameSocket>
  identity?: IdentityCrypto
  platform?: PhosphorApi['platform']
  /** A failed sign-in's message from the address (`takeSignInError`). */
  signInError?: string
}
function browserLifecycle(): BrowserLifecycle {
  return {
    subscribe(resume) {
      const visible = () => {
        if (document.visibilityState === 'visible') resume()
      }
      document.addEventListener('visibilitychange', visible)
      window.addEventListener('pageshow', resume)
      window.addEventListener('online', resume)
      return () => {
        document.removeEventListener('visibilitychange', visible)
        window.removeEventListener('pageshow', resume)
        window.removeEventListener('online', resume)
      }
    },
  }
}
function browserInvalidation(): BrowserInvalidation | null {
  if (typeof BroadcastChannel === 'undefined') return null
  const channel = new BroadcastChannel('phosphor.web.invalidation.v1')
  return {
    subscribe(invalidate) {
      const listener = (event: MessageEvent) => {
        if (event.data === 'invalidate') invalidate()
      }
      channel.addEventListener('message', listener)
      return () => channel.removeEventListener('message', listener)
    },
    publish: () => channel.postMessage('invalidate'),
    close: () => channel.close(),
  }
}
function browserStorage(): PreferenceStorage | undefined {
  try {
    return globalThis.localStorage
  } catch {
    return undefined
  }
}

const browserPlatform = (): PhosphorApi['platform'] =>
  /Mac|iPhone|iPad/.test(globalThis.navigator?.platform ?? '')
    ? 'darwin'
    : /Win/.test(globalThis.navigator?.platform ?? '')
      ? 'win32'
      : 'linux'

/** Install api before importing the shared UI; start only after installation. */
export function createBrowserApi(options: BrowserApiOptions = {}) {
  const invalidation =
    options.invalidation === undefined ? browserInvalidation() : options.invalidation
  const adapter = createRemoteApi({
    platform: options.platform ?? browserPlatform(),
    storage: options.storage === null ? undefined : (options.storage ?? browserStorage()),
    ownerChanged: options.reload ?? (() => location.reload()),
    control: (events) =>
      createBrowserControl({
        ...events,
        signInError: options.signInError,
        fetch: options.fetch ?? globalThis.fetch.bind(globalThis),
        navigate: options.navigate ?? ((path) => location.assign(path)),
      }),
    socket: options.socket ?? openHostSocket,
    identity: options.identity ?? browserCrypto,
    effects: options.openExternal
      ? { ...browserEffects, openExternal: options.openExternal }
      : browserEffects,
    notifications: createBrowserNotifications(),
    onInvalidate: (owner) => push.accountChanged(owner),
    onHostsChanged: () => push.sync(),
    hostView: { project: (view) => push.project(view) },
    broadcastLogout: () => invalidation?.publish(),
  })
  const { api, hosts, control, refresh } = adapter
  const offClicks = attachNotificationClicks(options.navigateNotification ?? navigateNotification)
  const push = createBrowserPush({ hosts, session: control.session, changed: adapter.hostsChanged })
  let stopped = false,
    started = false
  let poll: ReturnType<typeof setInterval> | undefined,
    clock: ReturnType<typeof setInterval> | undefined
  let offLifecycle = () => {},
    offInvalidation = () => {}
  const refreshQuietly = () => void refresh().catch(() => {})
  return {
    api,
    async start() {
      if (stopped) throw new Error('Browser adapter disposed.')
      if (!started) {
        started = true
        offLifecycle = (options.lifecycle ?? browserLifecycle()).subscribe(() => {
          hosts.wake()
          refreshQuietly()
        })
        // Another tab signed out: drop local state, then let Control say who is signed in.
        offInvalidation =
          invalidation?.subscribe(() => {
            control.invalidate()
            refreshQuietly()
          }) ?? (() => {})
        push.start()
        poll = setInterval(refreshQuietly, DIRECTORY_POLL_MS)
        clock = setInterval(hosts.reconcile, 5000)
      }
      // Only an outage rejects here: the poll and resume events retry it.
      await refresh().catch(() => {})
    },
    dispose() {
      if (stopped) return
      stopped = true
      adapter.dispose(() => {
        clearInterval(poll)
        clearInterval(clock)
        offClicks()
        push.dispose()
        offLifecycle()
        offInvalidation()
        invalidation?.close()
      })
    },
  }
}
