/** The native host's JSON-text relay, as the packaged WebView module injects it (bridge STATE.md). */
export interface NativeRelay {
  post(text: string): void
  onMessage(listener: (text: string) => void): () => void
  /** The native view pads the WebView by the system insets (Android); iOS's is edge to edge. */
  nativeInsets: boolean
}

type AndroidRelay = {
  postMessage(text: string): void
  addEventListener(type: 'message', listener: (event: { data: unknown }) => void): void
  removeEventListener(type: 'message', listener: (event: { data: unknown }) => void): void
}
type IosRelay = { postMessage(text: string): void }
type RelayWindow = Window & {
  PhosphorRealm?: AndroidRelay
  webkit?: { messageHandlers?: { PhosphorRealm?: IosRelay } }
}

/**
 * Android's WebMessageListener object, or iOS's script message handler plus the
 * `phosphor-realm` event. Null outside the app: the realm never falls back to a network.
 */
export function nativeRelay(page: RelayWindow = window): NativeRelay | null {
  const android = page.PhosphorRealm
  if (android) {
    return {
      nativeInsets: true,
      post: (text) => android.postMessage(text),
      onMessage(listener) {
        const receive = (event: { data: unknown }) => {
          if (typeof event.data === 'string') listener(event.data)
        }
        android.addEventListener('message', receive)
        return () => android.removeEventListener('message', receive)
      },
    }
  }
  const ios = page.webkit?.messageHandlers?.PhosphorRealm
  if (!ios) return null
  return {
    nativeInsets: false,
    post: (text) => ios.postMessage(text),
    onMessage(listener) {
      const receive = (event: Event) => {
        if (event instanceof MessageEvent && typeof event.data === 'string') listener(event.data)
      }
      page.addEventListener('phosphor-realm', receive)
      return () => page.removeEventListener('phosphor-realm', receive)
    },
  }
}
