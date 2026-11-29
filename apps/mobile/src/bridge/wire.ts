import { bytesToBase64 } from '@phosphor/shared/base64'
import {
  MOBILE_BRIDGE_LIMITS,
  type NativeToRealm,
  type RealmToNative,
} from '@phosphor/shared/mobile-bridge'

/**
 * The realm side the broker talks to. `send` and `onMessage` are the agreed seam; the optional
 * members are the contract's RealmPort extensions (STATE.md "Seam"):
 * - `post` takes the broker's own serialization, so no message is JSON-encoded twice.
 * - `clearStorage` and `reload` partition page storage on an owner change.
 */
export interface RealmEndpoint {
  send(message: NativeToRealm): void
  /** The handler returns whether the broker admitted the message's fence (RealmHost's rule). */
  onMessage(handler: (message: RealmToNative) => boolean): () => void
  post?(text: string): void
  clearStorage?(): Promise<void>
  reload?(): void
}

type Body<T = NativeToRealm> = T extends NativeToRealm
  ? Omit<T, 'v' | 'document' | 'epoch' | 'seq'>
  : never

/** UTF-8 length without an encoder allocation; only measured past a third of the cap. */
function utf8Length(text: string): number {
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
  const emit = (text: string, message: () => NativeToRealm) => {
    if (endpoint.post) endpoint.post(text)
    else endpoint.send(message())
  }
  function stream(text: string, first: number, at: number) {
    const bytes = new TextEncoder().encode(text)
    const size = MOBILE_BRIDGE_LIMITS.partBytes
    if (bytes.length > MOBILE_BRIDGE_LIMITS.streamBytes) return false
    const parts = Math.ceil(bytes.length / size)
    seq = first + parts - 1
    for (let index = 0; index < parts; index++) {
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
      emit(JSON.stringify(part), () => part)
    }
    return true
  }
  /** `body` is serialized once here; `prebuilt` is already-serialized JSON for its fields. */
  function send(body: Body, prebuilt?: string): number {
    const at = epoch(),
      next = seq + 1
    const stamp = `{"v":1,"document":${JSON.stringify(document)},"epoch":${at},"seq":${next},`
    const fields = prebuilt ?? JSON.stringify(body).slice(1, -1)
    const text = `${stamp}${fields}}`
    const message = () => JSON.parse(text) as NativeToRealm
    if (fitsEnvelope(text)) {
      seq = next
      emit(text, message)
      return next
    }
    if (!stream(text, next, at)) return 0
    return next
  }
  return {
    document,
    send,
    /** The next seq a broker-stamped message (Android Back) takes, consumed by the caller. */
    stamp(): { v: 1; document: string; epoch: number; seq: number } {
      return { v: 1, document, epoch: epoch(), seq: ++seq }
    },
  }
}
export type Outbound = ReturnType<typeof createOutbound>
