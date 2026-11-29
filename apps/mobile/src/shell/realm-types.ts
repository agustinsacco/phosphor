import type { NativeToRealm, RealmToNative } from '@phosphor/shared/mobile-bridge'

/**
 * The mounted WebView realm, as the broker sees it: BROKER's `RealmEndpoint`
 * (`src/bridge/wire.ts` on its branch), restated here until both land; integration keeps one.
 * - `onMessage` handlers answer whether the broker admitted the message (document, epoch, seq).
 * - `post` takes the broker's own serialization, so nothing is JSON-encoded twice.
 * - `clearStorage` deletes the page storage with no document mounted; `reload` mounts a new one.
 */
export interface RealmEndpoint {
  send(message: NativeToRealm): void
  onMessage(handler: (message: RealmToNative) => boolean): () => void
  post?(text: string): void
  clearStorage?(): Promise<void>
  reload?(): void
}

/** The broker's side of the seam (`createBroker` in `src/bridge/broker.ts`). */
export interface Broker {
  connect(endpoint: RealmEndpoint): () => void
  /** The next Android Back request for the current document; undefined leaves Back to Android. */
  backRequest(): Extract<NativeToRealm, { type: 'back' }> | undefined
}
