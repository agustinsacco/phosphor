import { describe, expect, it } from 'vitest'
import { bytesToBase64 } from '../src/base64'
import {
  MOBILE_BRIDGE_LIMITS,
  MOBILE_BRIDGE_UPDATE,
  MOBILE_BRIDGE_VERSION,
  createBridgeReassembler,
  decodeNativeMessage,
  decodeRealmMessage,
  type BridgePart,
} from '../src/mobile-bridge'

const stamp = { v: 1, document: 'doc-1', epoch: 2, seq: 5 } as const
const encode = (fields: object) => JSON.stringify({ ...stamp, ...fields })
const refusal = { ok: false, reason: 'invalid' }

describe('mobile bridge v1 literal baseline', () => {
  it('freezes version, user-visible mismatch message and all byte/credit limits', () => {
    expect(MOBILE_BRIDGE_VERSION).toBe(1)
    expect(MOBILE_BRIDGE_UPDATE).toBe('Update Phosphor to use this mobile shell.')
    expect(MOBILE_BRIDGE_LIMITS).toEqual({
      envelopeBytes: 65_536,
      partBytes: 32_768,
      streamBytes: 16_777_216,
      streams: 1,
      calls: 16,
      eventBatches: 8,
      liveEventBytes: 524_288,
    })
    expect(decodeNativeMessage(encode({ v: 2, type: 'back' }))).toEqual({
      ok: false,
      reason: 'version',
    })
    expect(decodeRealmMessage(encode({ v: '1', type: 'ack', replyTo: 2 }))).toEqual({
      ok: false,
      reason: 'version',
    })
  })

  it('freezes realm-to-native messages and rejects them in the reverse direction', () => {
    for (const shape of [
      { type: 'ready', epoch: 0, seq: 1 },
      { type: 'invoke', channel: 'hosts:openLane', args: ['host', 'lane'] },
      { type: 'ack', replyTo: 3 },
      { type: 'back.result', replyTo: 3, handled: false },
      { type: 'approval.review', ref: { hostId: 'host', confirmId: 'confirm' } },
      { type: 'approval.review', ref: { hostId: 'host', laneId: 'lane', dialogId: 'dialog' } },
      { type: 'device.effect', effect: { kind: 'haptic', style: 'selection' } },
      {
        type: 'device.effect',
        effect: { kind: 'save', name: 'file.txt', mime: 'text/plain', bytes: 'dGVzdA==' },
      },
      { type: 'device.effect', effect: { kind: 'openExternal', url: 'https://fixture.invalid' } },
    ]) {
      expect(decodeRealmMessage(encode(shape))).toEqual({
        ok: true,
        message: { ...stamp, ...shape },
      })
      expect(decodeNativeMessage(encode(shape))).toEqual(refusal)
    }
  })

  it('freezes native-to-realm messages and rejects them in the reverse direction', () => {
    for (const shape of [
      { type: 'result', replyTo: 2, status: 'ok', value: null },
      { type: 'result', replyTo: 2, status: 'error', message: 'refused' },
      { type: 'result', replyTo: 2, status: 'not-sent', message: 'offline' },
      { type: 'result', replyTo: 2, status: 'unknown', message: 'possibly dispatched' },
      { type: 'events', events: [{ topic: 'lane:changed', args: [{ text: 'text' }] }] },
      { type: 'back' },
      { type: 'route', route: { to: 'home' } },
      { type: 'route', route: { to: 'lane', hostId: 'host', laneId: 'lane' } },
      { type: 'lifecycle', state: 'foreground' },
      { type: 'lifecycle', state: 'background' },
      { type: 'lifecycle', state: 'offline' },
      { type: 'authority-changed' },
    ]) {
      expect(decodeNativeMessage(encode(shape))).toEqual({
        ok: true,
        message: { ...stamp, ...shape },
      })
      expect(decodeRealmMessage(encode(shape))).toEqual(refusal)
    }
  })

  it('rejects ambiguous authority and unsafe own keys, including in nested payloads', () => {
    for (const invalid of [
      { type: 'back.result', replyTo: 3, handled: 'true' },
      { type: 'ready', epoch: 1, seq: 1 },
      { type: 'ack', epoch: 0, replyTo: 1 },
      { type: 'ack', seq: Number.MAX_SAFE_INTEGER + 1, replyTo: 1 },
      { type: 'approval.review', ref: { hostId: 'host', confirmId: 'confirm', verdict: true } },
      {
        type: 'approval.review',
        ref: { hostId: 'host', laneId: 'lane', dialogId: 'dialog', confirmId: 'confirm' },
      },
      { type: 'device.effect', effect: { kind: 'haptic', style: 'selection', secret: true } },
    ])
      expect(decodeRealmMessage(encode(invalid))).toEqual(refusal)
    for (const key of ['__proto__', 'prototype', 'constructor']) {
      expect(
        decodeRealmMessage(encode({ type: 'invoke', channel: 'x', args: [{ [key]: 0 }] })),
      ).toEqual(refusal)
    }
    expect(decodeNativeMessage(encode({ type: 'back', code: 'ignored?' }))).toEqual(refusal)
    expect(
      decodeNativeMessage(
        encode({ type: 'result', replyTo: 1, status: 'ok', value: null, message: 'x' }),
      ),
    ).toEqual(refusal)
    expect(
      decodeNativeMessage(
        encode({ type: 'events', events: [{ topic: 'x', args: [], surprise: 1 }] }),
      ),
    ).toEqual(refusal)
  })

  it('admits Host-keyed native payloads whose own keys are reserved words; the realm stays strict', () => {
    const status = JSON.parse('{"constructor":"M ","__proto__":"A ","prototype":"??"}')
    const result = { type: 'result', replyTo: 2, status: 'ok', value: { status } }
    const decoded = decodeNativeMessage(encode(result))
    expect(decoded.ok).toBe(true)
    const value =
      decoded.ok && decoded.message.type === 'result' && decoded.message.status === 'ok'
        ? (decoded.message.value as { status: object })
        : null
    expect(value && Object.keys(value.status)).toEqual(['constructor', '__proto__', 'prototype'])
    const events = { type: 'events', events: [{ topic: 'hosts', args: [{ constructor: 1 }] }] }
    expect(decodeNativeMessage(encode(events)).ok).toBe(true)
    expect(decodeRealmMessage(encode({ type: 'invoke', channel: 'x', args: [status] }))).toEqual(
      refusal,
    )
  })

  it('bounds UTF-8 envelope and decoded part bytes', () => {
    const overhead = encode({ type: 'invoke', channel: 'x', args: [''] }).length
    const raw = (bytes: number) =>
      encode({ type: 'invoke', channel: 'x', args: ['é'.repeat(bytes / 2)] })
    expect(decodeRealmMessage(raw(65_536 - overhead)).ok).toBe(true)
    expect(decodeRealmMessage(raw(65_538 - overhead))).toEqual({ ok: false, reason: 'too-large' })
    const part = { type: 'part', stream: 5, index: 0, last: true, data: 'YQ==' }
    expect(decodeNativeMessage(encode(part))).toEqual({ ok: true, message: { ...stamp, ...part } })
    expect(decodeRealmMessage(encode(part))).toEqual({ ok: true, message: { ...stamp, ...part } })
    expect(decodeNativeMessage(encode({ ...part, last: false }))).toEqual(refusal)
    expect(
      decodeNativeMessage(encode({ ...part, data: bytesToBase64(new Uint8Array(32_769)) })),
    ).toEqual(refusal)
  })
})

function split(raw: string): BridgePart[] {
  const bytes = new TextEncoder().encode(raw)
  return Array.from({ length: Math.ceil(bytes.length / 32_768) }, (_, index) => ({
    ...stamp,
    seq: stamp.seq + index,
    type: 'part',
    stream: stamp.seq,
    index,
    last: (index + 1) * 32_768 >= bytes.length,
    data: bytesToBase64(bytes.subarray(index * 32_768, (index + 1) * 32_768)),
  }))
}

describe('ordered reassembly', () => {
  it('decodes a complete large message once, preserving UTF-8 across part boundaries', () => {
    const message = { type: 'result', status: 'ok', replyTo: 3, value: '🙂阝'.repeat(15_000) }
    const assembly = createBridgeReassembler('to-realm')
    const parts = split(encode(message))
    for (const piece of parts.slice(0, -1)) expect(assembly.push(piece)).toBeUndefined()
    const last = parts.at(-1)!
    expect(assembly.push(last)).toEqual({ ok: true, message: { ...stamp, ...message } })
    expect(assembly.push(last)).toEqual(refusal)
  })

  it('drops partial streams on interleave, reordered chunks, a new epoch, or reset', () => {
    const [head, tail] = split(
      encode({ type: 'invoke', channel: 'x', args: ['x'.repeat(34_000)] }),
    ) as [BridgePart, BridgePart]
    for (const wrong of [
      { ...head, seq: 7, stream: 7 },
      { ...tail, seq: 7, index: 2 },
      { ...tail, epoch: 3 },
    ]) {
      const assembly = createBridgeReassembler('to-native')
      expect(assembly.push(head)).toBeUndefined()
      expect(assembly.push(wrong)).toEqual(refusal)
      expect(assembly.push(tail)).toEqual(refusal)
    }
    const assembly = createBridgeReassembler('to-native')
    expect(assembly.push(head)).toBeUndefined()
    assembly.reset()
    expect(assembly.push(tail)).toEqual(refusal)
  })

  it('rejects an inner envelope with a different stamp or direction', () => {
    for (const shape of [{ type: 'back' }, { type: 'ack', epoch: 3, replyTo: 1 }]) {
      const [piece] = split(encode(shape))
      expect(createBridgeReassembler('to-native').push(piece!)).toEqual(refusal)
    }
  })

  it('admits a 16 MiB stream but refuses another part beyond the cap', () => {
    const empty = encode({ type: 'result', status: 'ok', replyTo: 3, value: '' })
    const large = empty.slice(0, -2) + 'a'.repeat(16_777_216 - empty.length) + '"}'
    const parts = split(large)
    expect(parts).toHaveLength(512)
    const assembly = createBridgeReassembler('to-realm')
    for (const piece of parts.slice(0, -1)) expect(assembly.push(piece)).toBeUndefined()
    const last = parts.at(-1)!
    expect(assembly.push({ ...last, last: false })).toEqual(refusal)
    for (const piece of parts.slice(0, -1)) expect(assembly.push(piece)).toBeUndefined()
    expect(assembly.push(last)?.ok).toBe(true)
  })
})

it('refuses a stream with malformed UTF-8 rather than changing its payload', () => {
  const bytes = new TextEncoder().encode(
    encode({ type: 'result', status: 'ok', replyTo: 3, value: '?' }),
  )
  bytes[bytes.indexOf(0x3f)] = 0xff
  expect(
    createBridgeReassembler('to-realm').push({
      ...stamp,
      type: 'part',
      stream: stamp.seq,
      index: 0,
      last: true,
      data: bytesToBase64(bytes),
    }),
  ).toEqual(refusal)
})
