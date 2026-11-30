import { bytesToBase64 } from '@phosphor/shared/base64'
import {
  MOBILE_BRIDGE_LIMITS,
  type NativeToRealm,
  type RealmToNative,
} from '@phosphor/shared/mobile-bridge'

/**
 * The realm side the broker talks to (STATE.md "Seam"). `send` and `post` return false when
 * nothing was delivered. `post` takes the broker's own serialization, so no message is
 * JSON-encoded twice. Without `clearStorage` and `reload` an owner change can't partition page
 * storage, so admission stays closed until the app restarts.
 */
export interface RealmEndpoint {
  send(message: NativeToRealm): boolean | void
  /** The handler returns whether the broker admitted the message's fence (RealmHost's rule). */
  onMessage(handler: (message: RealmToNative) => boolean): () => void
  /**
   * The native view started a new top-level document (load start, reload, renderer restart).
   * Each start admits at most one `ready`: a page can't re-announce itself into admission.
   */
  onDocumentStart(listener: () => void): () => void
  post?(text: string): boolean | void
  clearStorage?(): Promise<void>
  reload?(): void
}

type Body<T = NativeToRealm> = T extends NativeToRealm
  ? Omit<T, 'v' | 'document' | 'epoch' | 'seq'>
  : never

/** UTF-8 length without an encoder allocation. */
export function utf8Length(text: string): number {
  let bytes = 0
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code < 0x80) bytes += 1
    else if (code < 0x800) bytes += 2
    else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4
      i++
    } else bytes += 3
  }
  return bytes
}
export function fitsEnvelope(text: string): boolean {
  const max = MOBILE_BRIDGE_LIMITS.envelopeBytes
  return text.length <= max && (text.length <= max / 3 || utf8Length(text) <= max)
}

/** A message whose encoding exceeds one bridge stream (16 MiB) is refused with this text. */
export const STREAM_TOO_LARGE = 'This answer is too large for the phone app.'

/**
 * Native → realm messages for one document: stamps, one serialization per message, and part
 * streams for envelopes over 64 KiB. A stream's parts are posted back to back, so nothing
 * interleaves with it.
 */
export function createOutbound(endpoint: RealmEndpoint, document: string, epoch: () => number) {
  let seq = 0
  /** While held, texts wait here in order; a document change discards them with this outbound. */
  let held: string[] | null = null
  const deliver = (text: string, message: () => NativeToRealm) =>
    (endpoint.post ? endpoint.post(text) : endpoint.send(message())) !== false
  const emit = (text: string, message: () => NativeToRealm) =>
    held ? held.push(text) > 0 : deliver(text, message)
  function stream(text: string, first: number, at: number) {
    const bytes = new TextEncoder().encode(text)
    const size = MOBILE_BRIDGE_LIMITS.partBytes
    if (bytes.length > MOBILE_BRIDGE_LIMITS.streamBytes) return false
    const parts = Math.ceil(bytes.length / size)
    seq = first + parts - 1
    let delivered = true
    for (let index = 0; index < parts && delivered; index++) {
      const part = {
        v: 1,
        document,
        epoch: at,
        seq: first + index,
        type: 'part',
        stream: first,
        index,
        last: index === parts - 1,
        data: bytesToBase64(bytes.subarray(index * size, (index + 1) * size)),
      } as const
      delivered = emit(JSON.stringify(part), () => part)
    }
    return delivered
  }
  /**
   * `body` is serialized once here; `prebuilt` is already-serialized JSON for its fields.
   * Returns the message's seq, or 0 when it is too large or the endpoint refused it.
   */
  function send(body: Body, prebuilt?: string): number {
    const at = epoch(),
      next = seq + 1
    const stamp = `{"v":1,"document":${JSON.stringify(document)},"epoch":${at},"seq":${next},`
    const fields = prebuilt ?? JSON.stringify(body).slice(1, -1)
    const text = `${stamp}${fields}}`
    const message = () => JSON.parse(text) as NativeToRealm
    if (fitsEnvelope(text)) {
      seq = next
      return emit(text, message) ? next : 0
    }
    return stream(text, next, at) ? next : 0
  }
  return {
    document,
    send,
    /** Nothing crosses until `flush`: the owner's marker is still being written. */
    hold: () => void (held ??= []),
    /** Delivers what was held, in order, stopping at the first refusal as `send` would. */
    flush() {
      const texts = held ?? []
      held = null
      for (const text of texts) if (!deliver(text, () => JSON.parse(text) as NativeToRealm)) break
    },
    /** The next seq a broker-stamped message (Android Back) takes, consumed by the caller. */
    stamp(): { v: 1; document: string; epoch: number; seq: number } {
      return { v: 1, document, epoch: epoch(), seq: ++seq }
    },
  }
}
export type Outbound = ReturnType<typeof createOutbound>
