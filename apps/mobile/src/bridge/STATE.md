# Packaged realm transport

The native view transports JSON text, not executable source. `@phosphor/shared/mobile-bridge`
owns the wire envelope and byte limits, not channel authorization. The bridge accepts
no credentials and the broker must independently decode and authorize admitted
channel arguments/results, event topics, reviews and effects before any side effect.
The RN entry does not mount the realm yet.

| Input                            | Required receiver transition                                                                                                                             |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| New top-level document           | Fence the old document immediately. The new realm identifies itself with `ready` at epoch 0, seq 1; only the broker grants a non-zero epoch.             |
| `lifecycle` foreground           | Apply the broker's epoch; resume only after fresh directory admission; do not replay.                                                                    |
| `lifecycle` background / offline | Lock the same-owner projection. Settle unsent calls `not-sent`, dispatched calls `unknown`. Discard buffered work, drop late results, close stale dials. |
| `authority-changed`              | Revoke immediately, drop projections and old page storage (or use owner-partitioned storage), recreate at Home. Never reuse the old document.            |
| Overflow / renderer stalled      | Stop admitting work, fence the document, reset and rehydrate only under the current owner.                                                               |

`seq` increases independently in each direction for a document, including control
messages and chunk parts. Correlation `replyTo` is an exact request or batch seq,
not a cumulative ack. The receiver rejects gaps, duplicates and wrong document or
epoch; control messages that install a fresh broker epoch are the only epoch
transition. A WebView `loading` or `terminated` event also fences old work; the
transport does not own rehydration or authorization. A version error means stop
admission and show the update message; do not attempt backward compatibility.

A large message splits one UTF-8 JSON envelope into ordered base64 `part` data
(32 KiB decoded, 64 KiB per part envelope, 16 MiB total decoded); `stream` is
its first part seq. The inner envelope shares that first part's seq and stamp.
The receiver completes it once, without replaying or counting the inner seq twice.
Do not interleave other wire messages within a stream. Drop a partial stream on
fence/overflow; either endpoint may reject malformed or oversized data. One large
stream is admitted across both directions; the broker arbitrates outbound/inbound
credit. Reserve at most 16 concurrent calls, 8 unacked event batches and 512 KiB
of queued live events. These credit windows and lifecycle rules belong to the
endpoints, not the stateless wire decoder.

Flush queued events no later than the next animation frame (earlier on a full
batch). Apply every received batch immediately in stream order and acknowledge
asynchronously. Acks replenish credit only; the realm never waits on a round trip
before painting, and neither native transport adds frame scheduling. This is a
latency design, not a device benchmark; measure event-to-paint against the PWA.

## Native relay

The realm sets its receive handler before posting `ready`. On Android, send JSON
text with `window.PhosphorRealm.postMessage(text)` and receive it through that object's
`onmessage` (`event.data`). On iOS, send with
`window.webkit.messageHandlers.PhosphorRealm.postMessage(text)` and listen for the
`phosphor-realm` `MessageEvent` on `window`. The native origin and main-frame checks
are independent of the envelope's document stamp. An over-limit envelope sends
a bounded `too-large` error to the broker without forwarding the payload. A frame must never forward its
own child frames' messages. Outgoing JSON is passed as data on both platforms.

The RN view exposes a typed `send(message)` which returns false when there is no
usable endpoint. Its `onMessage` callback returns whether the broker admitted the
fence; only an admitted, correlated `back.result` can exit the Android app. No
reply after a second signals `stalled`; the broker can recover by remounting.
