import { describe, expect, it } from 'vitest'
import {
  MOBILE_BRIDGE_LIMITS,
  createBridgeReassembler,
  decodeNativeMessage,
  type NativeToRealm,
} from '@phosphor/shared/mobile-bridge'
import { createForwarder } from './forward'
import { createOutbound, fitsEnvelope, type RealmEndpoint } from './wire'

const tick = () => new Promise<void>((resolve) => queueMicrotask(resolve))
function sink() {
  const texts: string[] = []
  const endpoint: RealmEndpoint = {
    send: () => {
      throw new Error('the broker posts its own serialization')
    },
    post: (text) => void texts.push(text),
    onMessage: () => () => {},
    onDocumentStart: () => () => {},
  }
  return { texts, endpoint }
}
function decoded(texts: string[]): NativeToRealm[] {
  const parts = createBridgeReassembler('to-realm')
  return texts.flatMap((text) => {
    const result = decodeNativeMessage(text)
    if (!result.ok) throw new Error(result.reason)
    if (result.message.type !== 'part') return [result.message]
    const whole = parts.push(result.message)
    return whole?.ok ? [whole.message as NativeToRealm] : []
  })
}

describe('createOutbound', () => {
  it('stamps each message once, in seq order, and decodes with the shared decoder', () => {
    const { texts, endpoint } = sink()
    const out = createOutbound(endpoint, 'doc', () => 3)
    out.send({ type: 'lifecycle', state: 'foreground' })
    out.send({ type: 'result', replyTo: 4, status: 'ok', value: { a: 1 } })
    expect(decoded(texts)).toEqual([
      { v: 1, document: 'doc', epoch: 3, seq: 1, type: 'lifecycle', state: 'foreground' },
      {
        v: 1,
        document: 'doc',
        epoch: 3,
        seq: 2,
        type: 'result',
        replyTo: 4,
        status: 'ok',
        value: { a: 1 },
      },
    ])
  })

  it('streams an envelope over 64 KiB as parts that reassemble to one message', () => {
    const { texts, endpoint } = sink()
    const out = createOutbound(endpoint, 'doc', () => 1)
    const big = 'é'.repeat(MOBILE_BRIDGE_LIMITS.envelopeBytes)
    out.send({ type: 'result', replyTo: 2, status: 'ok', value: big })
    out.send({ type: 'lifecycle', state: 'background' })
    expect(texts.length).toBeGreaterThan(3)
    const messages = decoded(texts)
    expect(messages.map((m) => m.type)).toEqual(['result', 'lifecycle'])
    expect(messages[0]).toMatchObject({ seq: 1, value: big })
    expect(messages[1]!.seq).toBe(texts.length)
  })

  it('measures UTF-8 without an encoder like the decoder does', () => {
    const max = MOBILE_BRIDGE_LIMITS.envelopeBytes
    expect(fitsEnvelope('a'.repeat(max))).toBe(true)
    expect(fitsEnvelope('€'.repeat(max / 3 + 1))).toBe(false)
    expect(fitsEnvelope('😀'.repeat(max / 4))).toBe(true)
    expect(fitsEnvelope('😀'.repeat(max / 4 + 1))).toBe(false)
  })
})

describe('createForwarder (contract §3.7)', () => {
  it('flushes at the end of the task with no timer, and coalesces only when the realm is behind', async () => {
    const posts: string[] = []
    let seq = 0
    const forward = createForwarder({ post: (f) => (posts.push(f), ++seq), overflow: () => {} })
    forward.enqueue('hosts', [])
    forward.enqueue('pi:event:h', [{ kind: 'event' }])
    expect(posts).toHaveLength(0)
    await tick()
    expect(posts).toHaveLength(1)
    forward.enqueue('hosts', [])
    await tick()
    expect(posts).toHaveLength(2)
    forward.enqueue('a', [])
    forward.enqueue('b', [])
    await tick()
    expect(posts).toHaveLength(2)
    expect(forward.ack(1)).toBe(true)
    expect(forward.ack(1)).toBe(false)
    await tick()
    expect(posts.at(-1)).toBe(
      '"type":"events","events":[{"topic":"a","args":[]},{"topic":"b","args":[]}]',
    )
  })

  it('encodes each payload exactly once', async () => {
    let encoded = 0
    const value = { toJSON: () => (encoded++, { ok: true }) }
    const forward = createForwarder({ post: () => 1, overflow: () => {} })
    forward.enqueue('pi:event:h', [value])
    await tick()
    expect(encoded).toBe(1)
  })

  it('drops the live buffer past 512 KiB while behind and asks for a resync (T10)', async () => {
    let overflowed = 0
    let seq = 0
    const forward = createForwarder({ post: () => ++seq, overflow: () => overflowed++ })
    forward.enqueue('a', [])
    await tick()
    forward.enqueue('b', [])
    await tick()
    const chunk = 'x'.repeat(64 * 1024)
    for (let i = 0; i < 8; i++) forward.enqueue('pi:event:h', [chunk])
    expect(overflowed).toBe(1)
    expect(forward.pending()).toEqual({ unacked: 2, queued: 0 })
  })
})
