// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { MOBILE_BRIDGE_LIMITS } from '@phosphor/shared/mobile-bridge'
import { createNativeEnd } from './__fixtures__/native'
import { connectRealmWire } from './wire'

const DOC = '0123456789abcdef'

describe('connectRealmWire', () => {
  it('posts ready at epoch 0 and seq 1 before anything else', () => {
    const native = createNativeEnd()
    connectRealmWire(native.relay, DOC)
    expect(native.received).toEqual([{ v: 1, document: DOC, epoch: 0, seq: 1, type: 'ready' }])
  })

  it('installs the epoch from the ready reply and stamps later messages with it', () => {
    const native = createNativeEnd(7)
    const wire = connectRealmWire(native.relay, DOC)
    const seen = vi.fn()
    wire.onMessage(seen)
    native.ready()
    expect(wire.epoch()).toBe(7)
    wire.send({ type: 'invoke', channel: 'app:getPrefs', args: [] })
    expect(native.of('invoke')[0]).toMatchObject({ epoch: 7, seq: 2, document: DOC })
    expect(seen).toHaveBeenCalledOnce()
  })

  it("drops another document's messages and a stale epoch's", () => {
    const native = createNativeEnd()
    const wire = connectRealmWire(native.relay, DOC)
    const seen = vi.fn()
    wire.onMessage(seen)
    native.ready()
    native.raw(
      JSON.stringify({ v: 1, document: 'other', epoch: 1, seq: 2, type: 'authority-changed' }),
    )
    native.setEpoch(3)
    native.send({ type: 'events', events: [{ topic: 'hosts', args: [] }] })
    expect(seen).toHaveBeenCalledTimes(1)
  })

  it('stops on a sequence gap, a newer bridge version or a malformed message', () => {
    for (const raw of [
      JSON.stringify({ v: 1, document: DOC, epoch: 1, seq: 5, type: 'authority-changed' }),
      JSON.stringify({ v: 2, document: DOC, epoch: 1, seq: 1, type: 'authority-changed' }),
      '{"v":1',
    ]) {
      const native = createNativeEnd()
      const wire = connectRealmWire(native.relay, DOC)
      const failed = vi.fn()
      wire.onFailure(failed)
      native.raw(raw)
      expect(failed).toHaveBeenCalledWith(raw.includes('"v":2') ? 'version' : 'invalid')
      expect(() => wire.send({ type: 'ack', replyTo: 1 })).toThrow(/stopped/)
    }
  })

  it('splits a large invoke into parts the native end reassembles once', () => {
    const native = createNativeEnd()
    const wire = connectRealmWire(native.relay, DOC)
    native.ready()
    const data = 'é'.repeat(MOBILE_BRIDGE_LIMITS.envelopeBytes)
    const seq = wire.send({ type: 'invoke', channel: 'hosts:uploadAttachments', args: [data] })
    wire.send({ type: 'ack', replyTo: 1 })
    const [invoke] = native.of('invoke')
    expect(invoke).toMatchObject({ seq, args: [data] })
    // Parts used the seqs after the stream's first: the next message follows them.
    expect(native.of('ack')[0]!.seq).toBeGreaterThan(seq + 1)
  })

  it('reassembles a large native result', () => {
    const native = createNativeEnd()
    const wire = connectRealmWire(native.relay, DOC)
    const seen = vi.fn()
    wire.onMessage(seen)
    native.ready()
    const value = 'x'.repeat(3 * MOBILE_BRIDGE_LIMITS.partBytes)
    native.send({ type: 'result', replyTo: 2, status: 'ok', value })
    expect(seen).toHaveBeenLastCalledWith(expect.objectContaining({ replyTo: 2, value }))
  })

  it('Changes keyed by a file named like a reserved key reach the page and the wire keeps running', () => {
    // git.status maps file paths to codes: a repository may well hold `constructor`.
    const status = JSON.parse('{"constructor":"M ","__proto__":"A ","prototype":"??"}')
    for (const pad of ['', 'x'.repeat(3 * MOBILE_BRIDGE_LIMITS.partBytes)]) {
      const native = createNativeEnd()
      const wire = connectRealmWire(native.relay, DOC)
      const seen = vi.fn()
      const failed = vi.fn()
      wire.onMessage(seen)
      wire.onFailure(failed)
      native.ready()
      native.send({ type: 'result', replyTo: 2, status: 'ok', value: { status, pad } })
      expect(failed).not.toHaveBeenCalled()
      const value = seen.mock.lastCall?.[0].value as { status: object }
      expect(Object.keys(value.status)).toEqual(['constructor', '__proto__', 'prototype'])
      expect(Object.getPrototypeOf(value.status)).toBe(Object.prototype)
      expect(() => wire.send({ type: 'ack', replyTo: 1 })).not.toThrow()
    }
  })

  it('a message too large to send consumes no seq, so the next one still follows', () => {
    const native = createNativeEnd()
    const wire = connectRealmWire(native.relay, DOC)
    native.ready()
    const huge = 'x'.repeat(MOBILE_BRIDGE_LIMITS.streamBytes + 1)
    expect(() =>
      wire.send({ type: 'invoke', channel: 'hosts:uploadAttachments', args: [huge] }),
    ).toThrow(/too large/)
    wire.send({ type: 'invoke', channel: 'app:getPrefs', args: [] })
    expect(native.gaps).toEqual([])
    expect(native.of('invoke')).toMatchObject([{ channel: 'app:getPrefs', seq: 2 }])
  })

  it('a post that fails partway through a message stops the wire', () => {
    const native = createNativeEnd()
    const wire = connectRealmWire(
      {
        ...native.relay,
        post(text) {
          if (text.includes('"type":"part"') && text.includes('"index":1'))
            throw new Error('WebView gone')
          native.relay.post(text)
        },
      },
      DOC,
    )
    const failed = vi.fn()
    wire.onFailure(failed)
    native.ready()
    const data = 'x'.repeat(2 * MOBILE_BRIDGE_LIMITS.envelopeBytes)
    expect(() =>
      wire.send({ type: 'invoke', channel: 'hosts:uploadAttachments', args: [data] }),
    ).toThrow('WebView gone')
    expect(failed).toHaveBeenCalledWith('invalid')
    expect(() => wire.send({ type: 'ack', replyTo: 1 })).toThrow(/stopped/)
  })
})
