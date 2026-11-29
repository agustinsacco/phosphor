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

## Broker

`createBroker(deps)` in `broker.ts` is the Hermes side of this transport. It composes
`@phosphor/remote-api` with the native account, Bearer Control (`bearer-control.ts`),
the Noble identity, the `phosphor-socket` opener and the device effects. Tokens,
refresh tokens, grants and the Host sessions stay in Hermes. The realm gets only the
rows in `channels.ts` and the topics in `topics.ts`.

### Seam

- The realm side adapts its native view to `RealmEndpoint` (`wire.ts`):
  `send(message)` and `onMessage(handler)`. The handler returns whether the broker
  admitted the fence, which is the rule `RealmHost` uses for Back.
- Three optional members:
  - `post(text)`: takes the broker's own serialization, so no message is encoded twice.
  - `clearStorage()` and `reload()`: partition page storage.
- `connect(endpoint)` returns a disconnect function.
- `backRequest()` stamps the next Android `back`.
- `openLink(target, owner)` routes a push or link tap.
- `remote()` exposes the trusted adapter to trusted native code only.
- `deps.approvals` is the remote adapter's `ApprovalPort`. Its optional `review(ref)`
  answers `approval.review`; without it the answer is `unavailable`.
- `deps.opsGuard.admitInvoke(channel, args)` runs before every admitted invoke.
  A refusal of `ops:run` is answered in band as an `OpsRunResult` denial.

### Authority states

`state.ts` derives the phase from the native account and the client registration:

| Phase                      | Admits                                                                                                        |
| -------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `unconfigured`             | `account:get` and `account:signIn` answer signed-out with the configuration error; everything else is refused |
| `restoring`                | Holds every reply until the vault read settles                                                                |
| `signed-out`, `signing-in` | Rows marked `any`: account, theme, prefs read, open link, notify                                              |
| `registering`              | Those, plus `control:machines`                                                                                |
| `ready`                    | Every admitted row                                                                                            |

The lifecycle overlay is `MobileLifecycle.active()` (foreground and connected).
While inactive:

- Only `app:` and `account:` rows run; every other invoke answers `not-sent`.
- No grant is issued, so nothing new dials.

`transition(prev, next)` is a pure table, tested row by row:

| Change                               | Effects                                                                                                                 |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| Restore settles                      | Release held replies                                                                                                    |
| First owner                          | Fence, then compare the stored realm owner tag                                                                          |
| Session or client change, same owner | Fence. A first registration is not fenced.                                                                              |
| Sign-out or owner change             | Fence, send `authority-changed`, clear page storage, reload the document                                                |
| Active ↔ inactive                    | Fence, then `lifecycle`, whose stamp installs the new epoch. Foreground then wakes connections and reads the directory. |

The adapter invalidates its own lanes, Hosts, drafts and file bytes on the owner
change (`ControlEvents.invalidate`).

### Fencing and limits (`realm-link.ts`)

- A message is dropped when its document is not the current document or its seq is
  not the next one. Every part takes a seq; a reassembled message reuses its first
  part's seq.
- An invoke at a stale epoch answers `not-sent`.
- On every fence, a call already handed to the adapter answers `unknown`
  ("Not confirmed. Check the lane before retrying."). A queued call answers `not-sent`.
  A late settlement is discarded, and nothing is resent.
- More than 16 calls in flight answer `not-sent`.
- A new `ready` fences the previous document. The broker replies to seq 1 with
  `{platform, epoch}`.

### Events and latency (`forward.ts`, `wire.ts`)

- Each payload is JSON-encoded once, when it is enqueued. The envelope is built by
  string concatenation and handed to `post` unchanged.
- With fewer than two unacked batches, the queue flushes at the end of the current
  task (`queueMicrotask`). No timer is used, so the first event after idle is never
  delayed.
- Coalescing happens only while the realm is behind. It acks right after dispatch.
- Past 512 KiB queued while behind, the queue is dropped. Every open lane gets
  `{kind:'resync'}` and rehydrates.
- Envelopes over 64 KiB go out as one back-to-back part stream, up to 16 MiB.
- Lane topics (`pi:event:<handle>`) are subscribed when `hosts:openLane`,
  `hosts:createLane` or `pi:listLiveSessions` returns a handle, and dropped on
  `pi:disposeSession`.

### Page storage partition (`partition.ts`)

- Broker storage holds `REALM_OWNER_KEY`, a SHA-256 tag of the owner of the realm's
  page storage. The realm never sees it.
- Sign-out and owner change clear page storage, reload, and store an empty tag.
- The first owner of a launch whose tag differs from a non-empty stored tag clears
  and reloads too. The same owner signing in again keeps page storage.
