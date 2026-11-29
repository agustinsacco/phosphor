import type { NativeToRealm, RealmToNative } from '@phosphor/shared/mobile-bridge'

/** The mounted WebView realm, as the broker sees it: decoded messages in, typed messages out. */
export interface RealmEndpoint {
  send(message: NativeToRealm): void
  onMessage(listener: (message: RealmToNative) => void): () => void
}

/**
 * The broker's side of the seam (`createBroker` in `src/bridge/broker.ts`), typed structurally
 * until it lands. `back` stamps the next Android Back request for the current document; without
 * it (or with no admitted document) Back stays Android's.
 */
export interface Broker {
  connect(endpoint: RealmEndpoint): () => void
  back?(): Extract<NativeToRealm, { type: 'back' }> | undefined
}
