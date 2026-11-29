import { bytesToBase64 } from '@phosphor/shared/base64'
import {
  createBridgeReassembler,
  decodeNativeMessage,
  MOBILE_BRIDGE_LIMITS,
  MOBILE_BRIDGE_VERSION,
  type BridgeStamp,
  type NativeToRealm,
  type RealmToNative,
} from '@phosphor/shared/mobile-bridge'
import type { NativeRelay } from './relay'

type Unstamped<T> = T extends unknown ? Omit<T, keyof BridgeStamp> : never
/** A realm message before the wire stamps it; `ready` and parts are the wire's own. */
export type RealmBody = Unstamped<Exclude<RealmToNative, { type: 'ready' | 'part' }>>
/** A delivered native message; parts are reassembled before delivery. */
export type NativeMessage = Exclude<NativeToRealm, { type: 'part' }>
export type WireFailure = 'version' | 'invalid' | 'too-large'

export interface RealmWire {
  /** This document's id, random per load. */
  readonly document: string
  /** The broker's current epoch; 0 until it answers `ready`. */
  epoch(): number
  /** Stamp and post one message, split into parts when its envelope is too large. */
  send(body: RealmBody): number
  /** Every admitted native message, in order. */
  onMessage(listener: (message: NativeMessage) => void): void
  /** The wire stopped: a newer bridge version, a gap, or a malformed message. */
  onFailure(listener: (reason: WireFailure) => void): void
}

const encoder = new TextEncoder()
/** The broker installs an epoch only with these: its `ready` reply and lifecycle control. */
const installsEpoch = (message: NativeMessage) =>
  message.type === 'lifecycle' ||
  message.type === 'authority-changed' ||
  (message.type === 'result' && message.replyTo === 1)

/** Too large for one envelope? Cheap length bounds first; encode only near the limit. */
function oversized(text: string): boolean {
  const max = MOBILE_BRIDGE_LIMITS.envelopeBytes
  if (text.length > max) return true
  return text.length > max / 3 && encoder.encode(text).byteLength > max
}

/**
 * One envelope as wire text: itself, or ordered base64 parts of its UTF-8 JSON whose first part
 * shares its stamp (bridge STATE.md). Part `i` takes seq `envelope.seq + i`. Either direction.
 */
export function encodeFrames(envelope: BridgeStamp & { type: string }): string[] {
  const text = JSON.stringify(envelope)
  if (!oversized(text)) return [text]
  const bytes = encoder.encode(text)
  if (bytes.byteLength > MOBILE_BRIDGE_LIMITS.streamBytes)
    throw new Error('This is too large to send from the phone.')
  const size = MOBILE_BRIDGE_LIMITS.partBytes
  const count = Math.ceil(bytes.byteLength / size)
  const { v, document, epoch, seq } = envelope
  return Array.from({ length: count }, (_, index) =>
    JSON.stringify({
      v,
      document,
      epoch,
      seq: seq + index,
      type: 'part',
      stream: seq,
      index,
      last: index === count - 1,
      data: bytesToBase64(bytes.subarray(index * size, (index + 1) * size)),
    }),
  )
}

/**
 * The realm end of bridge v1: stamps `{v, document, epoch, seq}`, posts `ready` first and
 * admits native messages only for this document, in exact sequence, at the current epoch.
 */
export function connectRealmWire(
  relay: NativeRelay,
  document: string = crypto.randomUUID(),
): RealmWire {
  let epoch = 0
  let seq = 0
  let nativeSeq = 0
  let stopped = false
  let deliver: (message: NativeMessage) => void = () => {}
  let fail: (reason: WireFailure) => void = () => {}
  const parts = createBridgeReassembler('to-realm')
  const stamp = (): BridgeStamp => ({ v: MOBILE_BRIDGE_VERSION, document, epoch, seq: seq + 1 })

  function stop(reason: WireFailure) {
    if (stopped) return
    stopped = true
    parts.reset()
    fail(reason)
  }

  function admit(message: NativeMessage) {
    if (installsEpoch(message)) epoch = message.epoch
    else if (message.epoch !== epoch) return
    deliver(message)
  }

  function receive(raw: string) {
    if (stopped) return
    const decoded = decodeNativeMessage(raw)
    if (!decoded.ok) return stop(decoded.reason)
    const message = decoded.message
    // Another document's traffic is not ours to judge; a gap or replay in ours is fatal.
    if (message.document !== document) return
    if (message.seq !== nativeSeq + 1) return stop('invalid')
    nativeSeq = message.seq
    if (message.type !== 'part') return admit(message)
    const whole = parts.push(message)
    if (!whole) return
    if (!whole.ok) return stop(whole.reason)
    admit(whole.message as NativeMessage)
  }

  relay.onMessage(receive)
  relay.post(JSON.stringify({ ...stamp(), type: 'ready' }))
  seq = 1
  return {
    document,
    epoch: () => epoch,
    send(body) {
      if (stopped) throw new Error('The phone app connection stopped.')
      const envelope = { ...stamp(), ...body }
      // Framing may refuse the message (too large): only framed messages take seqs.
      const frames = encodeFrames(envelope)
      seq = envelope.seq + frames.length - 1
      try {
        for (const frame of frames) relay.post(frame)
      } catch (error) {
        // Some frames may have left: the broker's sequence no longer matches ours.
        stop('invalid')
        throw error
      }
      return envelope.seq
    },
    onMessage(listener) {
      deliver = listener
    },
    onFailure(listener) {
      fail = listener
    },
  }
}
