import { base64ToBytes } from './base64'

export const MOBILE_BRIDGE_VERSION = 1
export const MOBILE_BRIDGE_LIMITS = Object.freeze({
  envelopeBytes: 64 * 1024,
  partBytes: 32 * 1024,
  streamBytes: 16 * 1024 * 1024,
  streams: 1,
  calls: 16,
  eventBatches: 8,
  liveEventBytes: 512 * 1024,
})
export const MOBILE_BRIDGE_UPDATE = 'Update Phosphor to use this mobile shell.'
export const BIOMETRIC_ENROLLMENT_REQUIRED =
  'Enroll a strong biometric in your phone’s Settings, then try again. Nothing was sent.'

type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
export type BridgeStamp = { v: 1; document: string; epoch: number; seq: number }
type Message<T> = BridgeStamp & T
export type ApprovalRef =
  { hostId: string; confirmId: string } | { hostId: string; laneId: string; dialogId: string }
/**
 * The trusted reviewer's answer to `approval.review`: an outcome, never a verdict the realm
 * could send itself. `unknown`: the decision was sent but its receipt was lost and one re-read
 * could not settle it; it is never resent.
 */
export type ReviewOutcome =
  | 'approved'
  | 'denied'
  | 'cancelled'
  | 'expired'
  | 'changed'
  | 'busy'
  | 'unavailable'
  | 'enrollment-required'
  | 'unknown'
export type DeviceEffect =
  | { kind: 'haptic'; style: 'selection' }
  | { kind: 'save'; name: string; mime: string; bytes: string }
  | { kind: 'openExternal'; url: string }
export type BridgePart = Message<{
  type: 'part'
  stream: number
  index: number
  last: boolean
  data: string
}>
export type RealmToNative =
  | Message<{ type: 'ready'; epoch: 0; seq: 1 }>
  | Message<{ type: 'invoke'; channel: string; args: Json[] }>
  | Message<{ type: 'ack'; replyTo: number }>
  | Message<{ type: 'back.result'; replyTo: number; handled: boolean }>
  | Message<{ type: 'approval.review'; ref: ApprovalRef }>
  | Message<{ type: 'device.effect'; effect: DeviceEffect }>
  | BridgePart
export type BridgeResult = Message<
  { type: 'result'; replyTo: number } & (
    { status: 'ok'; value: Json } | { status: 'error' | 'not-sent' | 'unknown'; message: string }
  )
>
export type NativeToRealm =
  | BridgeResult
  | Message<{ type: 'events'; events: { topic: string; args: Json[] }[] }>
  | Message<{ type: 'back' }>
  | Message<{
      type: 'route'
      route: { to: 'home' } | { to: 'lane'; hostId: string; laneId: string }
    }>
  | Message<{ type: 'lifecycle'; state: 'foreground' | 'background' | 'offline' }>
  | Message<{ type: 'authority-changed' }>
  | BridgePart

type Obj = Record<string, unknown>
const object = (value: unknown): value is Obj =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const record = <K extends string>(value: unknown, keys: K[]): value is Record<K, unknown> =>
  object(value) &&
  Object.keys(value).length === keys.length &&
  keys.every((key) => Object.hasOwn(value, key))
const id = (value: unknown) => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,256}$/.test(value)
const name = (value: unknown) => typeof value === 'string' && /^[a-zA-Z0-9_.:-]{1,128}$/.test(value)
const uint = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
const positive = (value: unknown): value is number => uint(value) && value > 0
const text = (value: unknown, limit: number) =>
  typeof value === 'string' && value.length > 0 && value.length <= limit

const RESERVED_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

/**
 * Bounded depth and finite numbers both ways. `strictKeys` (realm → native only) also refuses
 * reserved-word own keys: the realm is untrusted. Native payloads carry Host data keyed by
 * arbitrary names (a Git status maps file paths), which `JSON.parse` keeps as own data
 * properties, never prototypes, exactly as the PWA receives them.
 */
function safeJson(value: unknown, strictKeys: boolean, depth = 0): boolean {
  if (depth > 64) return false
  if (typeof value === 'number') return Number.isFinite(value)
  if (Array.isArray(value)) return value.every((item) => safeJson(item, strictKeys, depth + 1))
  if (!object(value)) return true
  return Object.keys(value).every(
    (key) => !(strictKeys && RESERVED_KEYS.has(key)) && safeJson(value[key], strictKeys, depth + 1),
  )
}

function encodedBytes(data: unknown): number {
  if (typeof data !== 'string' || data.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(data))
    return -1
  return (data.length / 4) * 3 - (data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0)
}

function effect(value: unknown): boolean {
  if (!object(value)) return false
  switch (value.kind) {
    case 'haptic':
      return record(value, ['kind', 'style']) && value.style === 'selection'
    case 'openExternal':
      return record(value, ['kind', 'url']) && text(value.url, 2048)
    case 'save': {
      if (
        !record(value, ['kind', 'name', 'mime', 'bytes']) ||
        !text(value.name, 256) ||
        !text(value.mime, 128)
      )
        return false
      const length = encodedBytes(value.bytes)
      return length >= 0 && length <= MOBILE_BRIDGE_LIMITS.streamBytes
    }
    default:
      return false
  }
}

function approval(value: unknown): boolean {
  if (!object(value) || !id(value.hostId)) return false
  return record(value, ['hostId', 'confirmId'])
    ? id(value.confirmId)
    : record(value, ['hostId', 'laneId', 'dialogId']) && id(value.laneId) && id(value.dialogId)
}

const stampKeys = ['v', 'document', 'epoch', 'seq', 'type']
const keys = (value: Obj, ...extra: string[]) => record(value, [...stampKeys, ...extra])

function part(value: Obj): boolean {
  if (
    !keys(value, 'stream', 'index', 'last', 'data') ||
    !positive(value.stream) ||
    !uint(value.index) ||
    value.index >= MOBILE_BRIDGE_LIMITS.streamBytes / MOBILE_BRIDGE_LIMITS.partBytes ||
    value.seq !== value.stream + value.index ||
    typeof value.last !== 'boolean'
  )
    return false
  if (
    !value.last &&
    value.index + 1 === MOBILE_BRIDGE_LIMITS.streamBytes / MOBILE_BRIDGE_LIMITS.partBytes
  )
    return false
  const size = encodedBytes(value.data)
  return (
    size > 0 &&
    size <= MOBILE_BRIDGE_LIMITS.partBytes &&
    (value.last || size === MOBILE_BRIDGE_LIMITS.partBytes)
  )
}

function realmMessage(value: Obj): boolean {
  if (value.type === 'ready') return keys(value) && value.epoch === 0 && value.seq === 1
  if (value.epoch === 0) return false
  switch (value.type) {
    case 'invoke':
      return keys(value, 'channel', 'args') && name(value.channel) && Array.isArray(value.args)
    case 'ack':
      return keys(value, 'replyTo') && positive(value.replyTo)
    case 'back.result':
      return (
        keys(value, 'replyTo', 'handled') &&
        positive(value.replyTo) &&
        typeof value.handled === 'boolean'
      )
    case 'approval.review':
      return keys(value, 'ref') && approval(value.ref)
    case 'device.effect':
      return keys(value, 'effect') && effect(value.effect)
    case 'part':
      return part(value)
    default:
      return false
  }
}

function result(value: Obj): boolean {
  if (!positive(value.replyTo)) return false
  if (value.status === 'ok') return keys(value, 'replyTo', 'status', 'value')
  return (
    (value.status === 'error' || value.status === 'not-sent' || value.status === 'unknown') &&
    keys(value, 'replyTo', 'status', 'message') &&
    text(value.message, 4096)
  )
}

function route(value: unknown): boolean {
  if (!object(value)) return false
  return record(value, ['to'])
    ? value.to === 'home'
    : record(value, ['to', 'hostId', 'laneId']) &&
        value.to === 'lane' &&
        id(value.hostId) &&
        id(value.laneId)
}

function nativeMessage(value: Obj): boolean {
  if (value.epoch === 0) return false
  switch (value.type) {
    case 'result':
      return result(value)
    case 'events':
      return (
        keys(value, 'events') &&
        Array.isArray(value.events) &&
        value.events.length > 0 &&
        value.events.every(
          (item: unknown) =>
            record(item, ['topic', 'args']) && name(item.topic) && Array.isArray(item.args),
        )
      )
    case 'back':
    case 'authority-changed':
      return keys(value)
    case 'route':
      return keys(value, 'route') && route(value.route)
    case 'lifecycle':
      return (
        keys(value, 'state') &&
        (value.state === 'foreground' || value.state === 'background' || value.state === 'offline')
      )
    case 'part':
      return part(value)
    default:
      return false
  }
}

export type BridgeDecode<T> =
  { ok: true; message: T } | { ok: false; reason: 'invalid' | 'version' | 'too-large' }
const invalid = { ok: false, reason: 'invalid' } as const
const tooLarge = { ok: false, reason: 'too-large' } as const

/** `strictKeys` is the realm → native direction. */
function parse<T>(
  raw: string,
  accepts: (value: Obj) => boolean,
  strictKeys: boolean,
): BridgeDecode<T> {
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return invalid
  }
  if (!object(value) || !Object.hasOwn(value, 'v')) return invalid
  if (value.v !== MOBILE_BRIDGE_VERSION) return { ok: false, reason: 'version' }
  if (
    !id(value.document) ||
    !uint(value.epoch) ||
    !positive(value.seq) ||
    !accepts(value) ||
    !safeJson(value, strictKeys)
  )
    return invalid
  return { ok: true, message: value as T }
}

function fits(raw: string): boolean {
  const max = MOBILE_BRIDGE_LIMITS.envelopeBytes
  return (
    raw.length <= max && (raw.length <= max / 3 || new TextEncoder().encode(raw).byteLength <= max)
  )
}

export function decodeRealmMessage(raw: string): BridgeDecode<RealmToNative> {
  return fits(raw) ? parse(raw, realmMessage, true) : tooLarge
}

export function decodeNativeMessage(raw: string): BridgeDecode<NativeToRealm> {
  return fits(raw) ? parse(raw, nativeMessage, false) : tooLarge
}

/** One ordered stream per receiver; the broker also arbitrates cross-direction credit. */
export function createBridgeReassembler(direction: 'to-native' | 'to-realm') {
  let pending: { first: BridgePart; chunks: Uint8Array[]; size: number } | undefined
  const reset = () => {
    pending = undefined
  }
  function push(piece: BridgePart): BridgeDecode<RealmToNative | NativeToRealm> | undefined {
    if (!part(piece)) {
      reset()
      return invalid
    }
    if (!pending) {
      if (piece.index !== 0) return invalid
      pending = { first: piece, chunks: [], size: 0 }
    }
    const { first, chunks } = pending
    if (
      piece.document !== first.document ||
      piece.epoch !== first.epoch ||
      piece.stream !== first.stream ||
      piece.index !== chunks.length
    ) {
      reset()
      return invalid
    }
    const bytes = base64ToBytes(piece.data)
    pending.size += bytes.length
    if (pending.size > MOBILE_BRIDGE_LIMITS.streamBytes) {
      reset()
      return tooLarge
    }
    chunks.push(bytes)
    if (!piece.last) return undefined
    const merged = new Uint8Array(pending.size)
    reset()
    let offset = 0
    for (const chunk of chunks) {
      merged.set(chunk, offset)
      offset += chunk.length
    }
    let raw: string
    try {
      raw = new TextDecoder('utf-8', { fatal: true }).decode(merged)
    } catch {
      return invalid
    }
    const result = parse<RealmToNative | NativeToRealm>(
      raw,
      direction === 'to-native' ? realmMessage : nativeMessage,
      direction === 'to-native',
    )
    if (!result.ok) return result
    const msg = result.message
    if (
      msg.type === 'part' ||
      msg.type === 'ready' ||
      msg.document !== first.document ||
      msg.epoch !== first.epoch ||
      msg.seq !== first.seq
    )
      return invalid
    return result
  }
  return { push, reset }
}
