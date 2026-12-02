import {
  createBridgeReassembler,
  decodeRealmMessage,
  type NativeToRealm,
  type RealmToNative,
} from '@phosphor/shared/mobile-bridge'
import type { NativeRelay } from '../relay'
import { encodeFrames } from '../wire'

type Unstamped<T> = T extends unknown ? Omit<T, 'v' | 'document' | 'epoch' | 'seq'> : never
export type NativeBody = Unstamped<Exclude<NativeToRealm, { type: 'part' }>>

/** The native end of a relay for tests: decodes what the page posts and stamps replies. */
export function createNativeEnd(epoch = 1) {
  const received: RealmToNative[] = []
  const parts = createBridgeReassembler('to-native')
  let listener: (text: string) => void = () => {}
  let seq = 0
  let document = ''
  let realmSeq = 0
  /** Realm seqs that did not follow the previous one: the broker would refuse everything after. */
  const gaps: number[] = []
  const relay: NativeRelay = {
    nativeInsets: true,
    post(text) {
      const decoded = decodeRealmMessage(text)
      if (!decoded.ok) throw new Error(`Realm sent an invalid message: ${decoded.reason}`)
      let message = decoded.message
      if (message.seq !== realmSeq + 1) gaps.push(message.seq)
      realmSeq = message.seq
      if (message.type === 'part') {
        const whole = parts.push(message)
        if (!whole) return
        if (!whole.ok) throw new Error(`Realm sent an invalid stream: ${whole.reason}`)
        message = whole.message as RealmToNative
      }
      if (message.type === 'ready') document = message.document
      received.push(message)
    },
    onMessage(next) {
      listener = next
      return () => {
        listener = () => {}
      }
    },
  }
  const stamp = () => ({ v: 1 as const, document, epoch, seq: seq + 1 })
  return {
    relay,
    received,
    gaps,
    of: <T extends RealmToNative['type']>(type: T) =>
      received.filter((m): m is Extract<RealmToNative, { type: T }> => m.type === type),
    setEpoch(next: number) {
      epoch = next
    },
    /** Stamp and deliver, split into parts when large; returns the message seq. */
    send(body: NativeBody): number {
      const envelope = { ...stamp(), ...body } as Exclude<NativeToRealm, { type: 'part' }>
      const frames = encodeFrames(envelope)
      seq += frames.length
      for (const frame of frames) listener(frame)
      return envelope.seq
    },
    raw(text: string) {
      listener(text)
    },
    ready(platform: 'darwin' | 'linux' = 'linux') {
      return this.send({ type: 'result', replyTo: 1, status: 'ok', value: { platform } })
    },
  }
}
