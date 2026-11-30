import type { NativeRelay } from './relay'

/** Paint-only signal, consumed by the WebView itself, never forwarded to the broker. */
export function reportRealmTheme(relay: NativeRelay): void {
  const root = document.documentElement
  let scheduled = false
  const send = () => {
    if (scheduled) return
    scheduled = true
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        scheduled = false
        relay.post(root.classList.contains('dark') ? 'realm-theme:dark' : 'realm-theme:light')
      }),
    )
  }
  new MutationObserver(send).observe(root, { attributeFilter: ['class'] })
  send()
}
