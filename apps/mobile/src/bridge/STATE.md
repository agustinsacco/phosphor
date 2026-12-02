# Packaged realm transport

The native view transports JSON text, not executable source. `@phosphor/shared/mobile-bridge`
owns the wire envelope and byte limits, not channel authorization. The bridge accepts
no credentials and the broker must independently decode and authorize admitted
channel arguments/results, event topics, reviews and effects before any side effect.
Both directions bound nesting depth and refuse non-finite numbers. Only realm → native
payloads also refuse the own keys `__proto__`, `constructor` and `prototype`; native → realm
payloads carry Host data keyed by arbitrary names (a Git status maps file paths), which
`JSON.parse` keeps as plain own properties, as the PWA receives them.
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
fence; only an admitted, correlated `back.result` at the Back's own epoch can exit
the Android app. An admitted reply stamped with a newer epoch cancels the Back; a
refused one (at the old epoch, across a lifecycle fence) settles nothing, and if no
admitted reply follows within a second the Back lapses without exiting. Only no reply
at all after a second signals `stalled`; the broker can recover by remounting.

## Broker

`createBroker(deps)` in `broker.ts` is the Hermes side of this transport. It composes
`@phosphor/remote-api` with the native account, Bearer Control (`bearer-control.ts`),
the Noble identity, the `phosphor-socket` opener and the device effects. Tokens,
refresh tokens, grants and the Host sessions stay in Hermes. The realm gets only the
rows in `channels.ts` and the topics in `topics.ts`.

### Seam

- The realm side adapts its native view to `RealmEndpoint` (`wire.ts`):
  - `send(message)` and `post(text)` return false when nothing was delivered. `post`
    takes the broker's own serialization, so no message is encoded twice.
  - `onMessage(handler)`: the handler returns whether the broker admitted the fence,
    which is the rule `RealmHost` uses for Back.
  - `onDocumentStart(listener)` is required. The native view calls it when a new
    top-level document starts (load start, reload, renderer restart). The broker
    fences the old document at once and admits at most one `ready` per start, so a
    page can't re-announce itself into admission.
  - `clearStorage()` and `reload()` partition page storage. Without them an owner
    change keeps admission closed.
- `connect(endpoint)` returns a disconnect function, which voids every call.
- `backRequest()` stamps the next Android `back`.
- `openLink(target, owner)` routes a push or link tap bound to `owner`.
- `authority()` is the trusted reviewer's pin: `{owner, client, document, epoch}`, or
  null unless the broker is ready, active and has an admitted document.
- `remote()` exposes the trusted adapter to trusted native code only.
- `reopenDialog(handle, request)` re-emits a still-pending dialog to the current document
  as its lane's `extension-ui` event. The trusted reviewer calls it after refusing a
  realm reply that the page had already dropped.
- `deps.approvals` is the remote adapter's `ApprovalPort`. Its optional `review(ref)`
  answers `approval.review`; without it, or without an `authority()`, the answer is
  `unavailable`. Its optional `cancelAll()` runs on every fence, on every `connect`
  and when the current endpoint disconnects.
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
- No grant is issued and the socket opener refuses, so nothing dials, even a dial
  whose grant was already in flight. Nothing reconciles.

`transition(prev, next)` is a pure table, tested row by row:

| Change                               | Effects                                                                                 |
| ------------------------------------ | --------------------------------------------------------------------------------------- |
| Restore settles                      | Release held replies, then settle the page-storage owner                                |
| First owner                          | Fence, then settle the page-storage owner                                               |
| Session or client change, same owner | Fence. A first registration is not fenced.                                              |
| Sign-out or owner change             | Fence, send `authority-changed`, close admission, clear page storage, reload            |
| Active ↔ inactive                    | Fence, then `lifecycle`, whose stamp installs the new epoch. Then the background grace. |

The one completion that survives a same-authority lifecycle fence is an admitted
local `device.effect` save: the OS share sheet can background Phosphor until it
returns. It cannot start after a fence or replay, and only the original document
can receive its result. Sign-out and owner changes drop it without a result.
Host invokes and approval reviews are not exempt.

Every fence, endpoint replacement and disconnect also cancels an open approval review
(`cancelAll`). The adapter
invalidates its own lanes, Hosts, drafts and file bytes on the owner change
(`ControlEvents.invalidate`), and the broker then forgets this document's lane
subscriptions, so a lane opened again subscribes again.

### Background grace (`suspend.ts`)

- Background keeps the Host pool for 10 s, with no grant or dial admitted.
- After 10 s the pool is suspended with `hosts.suspend()`. Every socket closes, grant and
  dial flights are void, and pending commands settle `unknown` with no replay. Each Host
  keeps its last-known view (its lanes, repositories and capabilities) marked
  `reconnecting`, and adopted lanes stay adopted, so the realm keeps what it showed:
  nothing reads as removed and no open lane closes. A suspended pool dials nothing and
  marks no Host down from the heartbeat it read before the sleep.
- A foreground within the grace probes the kept sockets at once, as the PWA's resume
  does, and reads no directory and no grant. A dead socket reconnects.
- A later foreground, measured by wall clock because the OS may freeze the timer,
  suspends if it has not yet and re-admits Hosts from a fresh directory read. Each
  Host's last-known view stays until its new connection has answered; an open lane
  then re-attaches and re-reads, as after any reconnect.
- An owner change or sign-out still clears the pool (`hosts.clear()`), forgetting
  every Host at once.

### Fencing and limits (`realm-link.ts`)

- A message is dropped when its document is not the current document or its seq is
  not the next one. Every part takes a seq; a reassembled message reuses its first
  part's seq.
- An invoke at a stale epoch answers `not-sent`, a review `cancelled`, an effect
  `not-sent`.
- Invokes, reviews and effects share one window of 16 calls; more answer `not-sent`
  (a review `busy`). Each call holds a pin. The router rechecks it after the restore
  hold and right before the adapter or a broker row runs. A link confirmation is pinned
  to the admitted document (its link, document and epoch) and opens only if that same
  document is still live: a fence, disconnect, new document or disposal voids it.
- A fence answers every call at the epoch the realm still holds, before `E++`. A
  dispatched call answers `unknown` ("Not confirmed. Check the lane before
  retrying."), a queued one `not-sent`, and a review `cancelled`. A late settlement is
  discarded, and nothing is resent.
- A new document, or a disconnect, voids every call without an answer.
- Error text is bounded to the realm decoder's 1–4096 characters.
- A `ready` is answered on seq 1 with `{platform, epoch}` once page storage is settled.
- A tap is kept, at most one, until a document is admitted and the directory read; an
  owner change drops it. `openLink` returns false when it was neither delivered nor kept.
  The realm then holds the latest `openLane` event until the shell's listener attaches
  (after its authenticated mount), and drops it on `authority-changed`.

### Events and latency (`forward.ts`, `wire.ts`)

- Each payload is JSON-encoded once, when it is enqueued. The envelope is built by
  string concatenation and handed to `post` unchanged.
- With fewer than two unacked batches, the queue flushes at the end of the current
  task (`queueMicrotask`). No timer is used, so the first event after idle is never
  delayed.
- Coalescing happens only while the realm is behind. It acks right after dispatch.
- Past 512 KiB of UTF-8 queued while behind, or when the endpoint refuses a batch,
  the queue is dropped. Every open lane gets `{kind:'resync'}` and rehydrates.
- No ack for 10 s writes off the batches in flight and resyncs the same way.
- A fence frees the old epoch's credits; queued events flush after the new epoch.
- Envelopes over 64 KiB go out as one back-to-back part stream, up to 16 MiB.
- Lane topics (`pi:event:<handle>`) are subscribed when `hosts:openLane`,
  `hosts:createLane` or `pi:listLiveSessions` returns a handle, and dropped on
  `pi:disposeSession`.

### Page storage partition (`partition.ts`)

- The owner marker (`owner-marker.ts`) records whose page storage the WebView holds: an
  owner's SHA-256 tag, or `none` for storage that was cleared and has had no owner since.
  It has its own file (`documentDirectory/phosphor/realm-owner`), separate from
  write-behind preferences, and each write settles only once it is on disk. The realm
  never sees it.
- Admission is closed until the marker proves the page storage belongs to the current
  owner or is clean. Any other tag, an absent or unreadable one included, closes
  admission at once, clears page storage, writes the new tag and only then reloads.
- A first owner over `none` keeps its document, but nothing more reaches it (replies,
  events) until the owner's tag is written; then what was held crosses in order. The same
  owner relaunching keeps page storage.
- A rejected or missing clear, or a rejected marker write, keeps admission closed (a
  first owner's held document is refused). The next foreground or connect clears and
  writes again. Without a marker file every launch clears once.
- `broker-storage.ts` holds the broker's preferences: one JSON record (at most 256 KiB) in
  the app's document directory, read once at start and written behind, one write in
  flight with later changes coalesced.
