import { randomUUID } from 'node:crypto'
import { vi } from 'vitest'
import {
  createBridgeReassembler,
  decodeNativeMessage,
  decodeRealmMessage,
  type NativeToRealm,
  type RealmToNative,
} from '@phosphor/shared/mobile-bridge'
import type { RealmEndpoint } from '../wire'

type Body = RealmToNative extends infer T
  ? T extends RealmToNative
    ? Omit<T, 'v' | 'document' | 'epoch' | 'seq'>
    : never
  : never

/** The broker installs an epoch only with these, as the realm wire admits them. */
const installsEpoch = (message: NativeToRealm) =>
  message.type === 'lifecycle' ||
  message.type === 'authority-changed' ||
  (message.type === 'result' && message.replyTo === 1)

/** One page's side of the wire: its document, both seqs and the epoch it installed. */
function newPage() {
  return {
    document: `doc-${randomUUID()}`,
    seq: 1,
    nativeSeq: 0,
    epoch: 0,
    parts: createBridgeReassembler('to-realm'),
  }
}
type Page = ReturnType<typeof newPage>

/** The real realm wire's admission of one native text; throws on what stops that wire. */
function admitNative(page: Page, text: string): NativeToRealm | null {
  const decoded = decodeNativeMessage(text)
  if (!decoded.ok) throw new Error(`bad native message: ${decoded.reason}`)
  const raw = decoded.message
  if (raw.document !== page.document) return null
  if (raw.seq !== page.nativeSeq + 1) throw new Error(`native seq gap at ${raw.seq}`)
  page.nativeSeq = raw.seq
  let message: NativeToRealm = raw
  if (raw.type === 'part') {
    const whole = page.parts.push(raw)
    if (!whole) return null
    if (!whole.ok) throw new Error(`bad stream: ${whole.reason}`)
    message = whole.message as NativeToRealm
  }
  if (installsEpoch(message)) page.epoch = message.epoch
  else if (message.epoch !== page.epoch) return null
  return message
}

const resultIn = (received: NativeToRealm[], replyTo: number, timeout: number) =>
  vi.waitFor(
    () => {
      const found = received.find((m) => m.type === 'result' && m.replyTo === replyTo)
      if (!found || found.type !== 'result') throw new Error(`no result for ${replyTo}`)
      return found
    },
    { timeout },
  )

/** The native view's side: every text goes to `receive`; a reload starts a new document. */
function fakeEndpoint(view: { receive(text: string): void; reload(): void }) {
  let handler: ((message: RealmToNative) => boolean) | undefined
  const starts = new Set<() => void>()
  return {
    send: (message) => view.receive(JSON.stringify(message)),
    post: (text) => view.receive(text),
    onMessage(fn) {
      handler = fn
      return () => {
        if (handler === fn) handler = undefined
      }
    },
    onDocumentStart(fn) {
      starts.add(fn)
      return () => starts.delete(fn)
    },
    clearStorage: vi.fn(async () => {}),
    /** A reload starts a new native document, whose page then posts `ready`. */
    reload: vi.fn(() => queueMicrotask(view.reload)),
    /** The page posts one message to the broker; returns the broker's admission. */
    deliver: (message: RealmToNative) => handler?.(message) ?? false,
    /** The native view started a new top-level document. */
    start: () => [...starts].forEach((listener) => listener()),
  } satisfies RealmEndpoint & Record<string, unknown>
}

const eventsIn = (received: NativeToRealm[], topic: string) =>
  received.flatMap((m) => (m.type === 'events' ? m.events.filter((e) => e.topic === topic) : []))

/**
 * The realm as the broker sees it over a RealmEndpoint, with the real realm wire's rules
 * (apps/mobile/webview): the shared decoders, reassembled parts, exact native seq, and an
 * epoch installed only by the broker's control messages. A wire failure stops the realm, as the
 * real one does. Events are acked right after delivery, as the stub does.
 */
export function fakeRealm() {
  const wire: string[] = []
  const received: NativeToRealm[] = []
  /** Every delivered message of every document, for canary checks on reassembled text. */
  const history: NativeToRealm[] = []
  const failures: string[] = []
  let page = newPage()
  page.seq = 0
  const realm = {
    wire,
    received,
    history,
    failures,
    get document() {
      return page.document
    },
    endpoint: fakeEndpoint({
      receive: (text) => realm.receive(text),
      reload: () => realm.navigate(),
    }),
    receive(text: string) {
      wire.push(text)
      if (failures.length) return
      try {
        const message = admitNative(page, text)
        if (!message) return
        received.push(message)
        history.push(message)
        if (message.type === 'events')
          queueMicrotask(() => realm.post({ type: 'ack', replyTo: message.seq }))
      } catch (error) {
        failures.push(error instanceof Error ? error.message : String(error))
      }
    },
    /** Post as the page; `at` overrides the stamp's epoch, as a page that missed a fence. */
    post(body: Body, at = page.epoch): boolean {
      const message = { v: 1, document: page.document, epoch: at, seq: ++page.seq, ...body }
      const decoded = decodeRealmMessage(JSON.stringify(message))
      if (!decoded.ok) throw new Error(`bad realm message: ${decoded.reason}`)
      return realm.endpoint.deliver(decoded.message)
    },
    /** The native view started a new top-level document (Android onPageStarted, iOS commit). */
    start: () => realm.endpoint.start(),
    /** A new native document whose page posts `ready`. */
    navigate() {
      realm.start()
      return realm.announce()
    },
    /** The current page posts a fresh `ready`, with no new native document behind it. */
    announce() {
      page = newPage()
      received.length = 0
      const { document } = page
      return realm.endpoint.deliver({ v: 1, document, epoch: 0, seq: 1, type: 'ready' })
    },
    /** A new document: epoch 0, seq 1, then the broker's reply installs the epoch. */
    async ready() {
      realm.navigate()
      return realm.result(1)
    },
    result: (replyTo: number, timeout = 3000) => resultIn(received, replyTo, timeout),
    seq: () => page.seq,
    /** Post an invoke now; the result arrives later. */
    send(channel: string, ...args: unknown[]) {
      realm.post({ type: 'invoke', channel, args: args as never })
      return page.seq
    },
    async invoke(channel: string, ...args: unknown[]) {
      return realm.result(realm.send(channel, ...args))
    },
    events: (topic: string) => eventsIn(received, topic),
  }
  return realm
}
export type FakeRealm = ReturnType<typeof fakeRealm>
