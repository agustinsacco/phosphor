import {
  MOBILE_BRIDGE_LIMITS,
  createBridgeReassembler,
  type ApprovalRef,
  type DeviceEffect,
  type NativeToRealm,
  type RealmToNative,
} from '@phosphor/shared/mobile-bridge'
import type { PhosphorPlatform } from '@phosphor/shared/ipc'
import { createForwarder, type Forwarder } from './forward'
import { laneTopic } from './topics'
import { STREAM_TOO_LARGE, createOutbound, type Outbound, type RealmEndpoint } from './wire'

export type InvokeOutcome =
  { status: 'ok'; value: unknown } | { status: 'error' | 'not-sent' | 'unknown'; message: string }

/** One call's pin: `live` is false once a fence, a new document or a disconnect voided it. */
export interface CallPin {
  live(): boolean
  /** The trusted adapter has it: a fence now answers `unknown`, not `not-sent`. */
  dispatched(): void
}

/** What one document's link needs from the broker. */
export interface LinkCore {
  epoch(): number
  platform: PhosphorPlatform
  /** Admit and run one invoke; `live` is rechecked right before any side effect. */
  invoke(
    channel: string,
    args: unknown[],
    dispatched: () => void,
    live: () => boolean,
  ): Promise<InvokeOutcome>
  /** Subscribe this document to the forwarded global topics. */
  subscribe(enqueue: (topic: string, args: unknown[]) => void): () => void
  onSessionPush(handle: string, listener: (push: unknown) => void): () => void
  review(ref: ApprovalRef, pin: CallPin): Promise<string>
  effect(effect: DeviceEffect, pin: CallPin): Promise<void>
  /** The document changed (a new one announced itself, or the native view left it): fence. */
  adopted(): void
  /** False while the owner's page storage is unsettled; a `ready` waits until it is. */
  admitting(): boolean
  /** A document was admitted and answered; queued taps may go to it now. */
  opened(): void
}

export const NOT_SENT = 'Not sent: the phone was offline or in the background.'
export const NOT_CONFIRMED = 'Not confirmed. Check the lane before retrying.'
const BUSY = 'Too many requests at once. Try again.'
/** The realm decoder's rule for result text (`mobile-bridge.ts` `result`): 1–4096 chars. */
const MESSAGE_CHARS = 4096
type Reply = (replyTo: number, outcome: InvokeOutcome) => void

/** Bounded public text: a message the realm decoder refuses would stop its wire. */
export function publicMessage(text: unknown): string {
  if (typeof text !== 'string' || !text) return 'Failed.'
  return text.length > MESSAGE_CHARS ? `${text.slice(0, MESSAGE_CHARS - 1)}…` : text
}
const failed = (error: unknown): InvokeOutcome => ({
  status: 'error',
  message: publicMessage(error instanceof Error ? error.message : undefined),
})

const handleOf = (value: unknown): string | null =>
  value &&
  typeof value === 'object' &&
  typeof (value as { sessionId?: unknown }).sessionId === 'string'
    ? (value as { sessionId: string }).sessionId
    : null

/** The lane topics this document opened: subscribed on open, dropped on dispose. */
function laneWatch(core: LinkCore, enqueue: (topic: string, args: unknown[]) => void) {
  const lanes = new Map<string, () => void>()
  const watch = (handle: string | null) => {
    if (!handle || lanes.has(handle)) return
    lanes.set(
      handle,
      core.onSessionPush(handle, (push) => enqueue(laneTopic(handle), [push])),
    )
  }
  return {
    handles: () => [...lanes.keys()],
    track(channel: string, args: unknown[], value: unknown) {
      if (channel === 'hosts:openLane' || channel === 'hosts:createLane') watch(handleOf(value))
      else if (channel === 'pi:listLiveSessions' && Array.isArray(value))
        for (const info of value) watch(handleOf(info))
      else if (channel === 'pi:disposeSession' && typeof args[0] === 'string') {
        lanes.get(args[0])?.()
        lanes.delete(args[0])
      }
    },
    clear() {
      for (const off of lanes.values()) off()
      lanes.clear()
    },
  }
}

export type ShareSheetFence = 'keep' | 'drop' | 'settle'
type CallKind = 'invoke' | 'review' | 'effect' | 'share-sheet'
type Work = (pin: CallPin) => Promise<InvokeOutcome>

/** What a fence answers: a review is cancelled; other calls are unknown once dispatched. */
const fenced = (kind: CallKind, dispatched: boolean): InvokeOutcome =>
  kind === 'review'
    ? { status: 'ok', value: 'cancelled' }
    : dispatched
      ? { status: 'unknown', message: NOT_CONFIRMED }
      : { status: 'not-sent', message: NOT_SENT }

/**
 * At most 16 calls in flight, reviews and effects included. A fence answers every one; a call
 * voided by a fence, a new document or a disconnect never settles or dispatches afterwards.
 */
function callWindow(reply: Reply) {
  const calls = new Map<number, { dispatched: boolean; kind: CallKind }>()
  return {
    run(seq: number, kind: CallKind, work: Work) {
      if (calls.size >= MOBILE_BRIDGE_LIMITS.calls)
        return reply(
          seq,
          kind === 'review'
            ? { status: 'ok', value: 'busy' }
            : { status: 'not-sent', message: BUSY },
        )
      const call = { dispatched: false, kind }
      calls.set(seq, call)
      const live = () => calls.get(seq) === call
      const settle = (outcome: InvokeOutcome) => {
        if (!live()) return
        calls.delete(seq)
        reply(seq, outcome)
      }
      const pin = { live, dispatched: () => void (call.dispatched = true) }
      // Started in this task, so a call keeps the order the realm sent it in.
      let started: Promise<InvokeOutcome>
      try {
        started = work(pin)
      } catch (error) {
        started = Promise.reject(error)
      }
      started.then(settle, (error: unknown) => settle(failed(error)))
    },
    /** Every fence (`E++`): answered at the epoch the realm still holds. */
    fence(shareSheet: ShareSheetFence) {
      for (const [seq, call] of calls) {
        const share = call.kind === 'share-sheet'
        if (share && shareSheet === 'keep') continue
        calls.delete(seq)
        if (!share || shareSheet !== 'drop') reply(seq, fenced(call.kind, call.dispatched))
      }
    },
    /** The document is gone: void every call without an answer. */
    drop: () => calls.clear(),
  }
}

interface Route {
  core: LinkCore
  calls: ReturnType<typeof callWindow>
  track: ReturnType<typeof laneWatch>['track']
  reply: Reply
  ack(seq: number): void
}

function runInvoke(r: Route, seq: number, channel: string, args: unknown[]) {
  r.calls.run(seq, 'invoke', async (pin) => {
    const outcome = await r.core.invoke(channel, args, pin.dispatched, pin.live)
    if (outcome.status === 'ok' && pin.live()) r.track(channel, args, outcome.value)
    return outcome
  })
}

/** A fenced message from the current document; returns whether its epoch was current. */
function dispatchMessage(r: Route, message: RealmToNative, streamed: boolean): boolean {
  const current = message.epoch === r.core.epoch()
  if (message.type === 'invoke') {
    if (current) runInvoke(r, message.seq, message.channel, message.args)
    else r.reply(message.seq, { status: 'not-sent', message: NOT_SENT })
  } else if (message.type === 'approval.review') {
    const { ref } = message
    if (current)
      r.calls.run(message.seq, 'review', async (pin) => ({
        status: 'ok',
        value: await r.core.review(ref, pin),
      }))
    else r.reply(message.seq, { status: 'ok', value: 'cancelled' })
  } else if (message.type === 'ack') {
    if (current) r.ack(message.replyTo)
  } else if (message.type === 'device.effect') {
    const { effect } = message
    if (current)
      r.calls.run(message.seq, effect.kind === 'save' ? 'share-sheet' : 'effect', async (pin) => {
        await r.core.effect(effect, pin)
        return { status: 'ok', value: null }
      })
    else r.reply(message.seq, { status: 'not-sent', message: NOT_SENT })
  } else if (message.type !== 'back.result' || streamed) return false
  return current
}

interface Session {
  out?: Outbound
  forwarder?: Forwarder
  lastSeq: number
  offGlobal: () => void
}

/** Results for the current document; one too large for a stream still gets an answer. */
function replier(s: Session): Reply {
  return (replyTo, outcome) => {
    const sent = s.out?.send(
      outcome.status === 'ok'
        ? { type: 'result', replyTo, status: 'ok', value: (outcome.value ?? null) as never }
        : {
            type: 'result',
            replyTo,
            status: outcome.status,
            message: publicMessage(outcome.message),
          },
    )
    if (sent === 0)
      s.out?.send({ type: 'result', replyTo, status: 'error', message: STREAM_TOO_LARGE })
  }
}

/** One `ready` per native document start; it waits while the broker admits no document. */
function readyGate(core: LinkCore) {
  // The connect itself stands for the document the view may already hold.
  let generation = 1,
    used = 0
  let held: { document: string; generation: number } | undefined
  return {
    /** A page posted `ready`: false when its native document already announced itself. */
    announce(document: string): boolean {
      if (used === generation) return false
      used = generation
      held = { document, generation }
      return true
    },
    /** The held document, once the broker admits it and no newer document started. */
    take(): string | undefined {
      if (!held || held.generation !== generation || !core.admitting()) return undefined
      const { document } = held
      held = undefined
      return document
    },
    started() {
      generation++
      held = undefined
    },
    /** Revoked: the current document's `ready` is spent, even if it never posted one. */
    spend() {
      used = generation
      held = undefined
    },
    clear: () => void (held = undefined),
  }
}

/** One message from the endpoint; returns whether its fence was admitted. */
function receive(
  s: Session,
  parts: ReturnType<typeof createBridgeReassembler>,
  route: Route,
  message: RealmToNative,
): boolean {
  if (!s.out || message.document !== s.out.document) return false
  // Every wire message, each part included, takes the next seq; a reassembled message shares
  // its first part's seq and is not counted again.
  if (message.seq !== s.lastSeq + 1) return false
  s.lastSeq = message.seq
  if (message.type !== 'part') return dispatchMessage(route, message, false)
  const done = parts.push(message)
  if (done?.ok) return dispatchMessage(route, done.message as RealmToNative, true)
  return !done
}

interface DocumentParts {
  s: Session
  parts: ReturnType<typeof createBridgeReassembler>
  calls: ReturnType<typeof callWindow>
  lanes: ReturnType<typeof laneWatch>
  enqueue: (topic: string, args: unknown[]) => void
  reply: Reply
}

/** Adopting a document and letting one go. */
function documentOps(endpoint: RealmEndpoint, core: LinkCore, d: DocumentParts) {
  const { s, lanes, enqueue } = d
  /** T10: events were lost. Every open lane rehydrates and Hosts are re-announced. */
  function overflow() {
    for (const handle of lanes.handles()) enqueue(laneTopic(handle), [{ kind: 'resync' }])
    enqueue('hosts', [])
  }
  function detach() {
    d.calls.drop()
    s.offGlobal()
    s.offGlobal = () => {}
    lanes.clear()
    s.forwarder?.stop()
    s.forwarder = undefined
    d.parts.reset()
  }
  function adopt(document: string) {
    core.adopted()
    detach()
    s.lastSeq = 1
    const out = (s.out = createOutbound(endpoint, document, core.epoch))
    s.forwarder = createForwarder({ post: (fields) => out.send({} as never, fields), overflow })
    s.offGlobal = core.subscribe(enqueue)
    d.reply(1, { status: 'ok', value: { platform: core.platform, epoch: core.epoch() } })
    core.opened()
  }
  return { detach, adopt }
}

/**
 * One realm document at a time over one endpoint: STATE.md fencing (document, epoch, seq), the
 * call window, event forwarding and the lane topics this document opened. A `ready` is admitted
 * once per native document start, and only while the broker admits documents at all.
 */
export function createRealmLink(endpoint: RealmEndpoint, core: LinkCore) {
  const s: Session = { lastSeq: 0, offGlobal: () => {} }
  const parts = createBridgeReassembler('to-native')
  const reply = replier(s)
  const enqueue = (topic: string, args: unknown[]) => s.forwarder?.enqueue(topic, args)
  const lanes = laneWatch(core, enqueue)
  const calls = callWindow(reply)
  const gate = readyGate(core)
  const { detach, adopt } = documentOps(endpoint, core, { s, parts, calls, lanes, enqueue, reply })
  /** Admits the held `ready` if its native document is still the current one. */
  function release() {
    const document = gate.take()
    if (document) adopt(document)
  }
  /** The native view left the document: nothing more crosses to it. */
  function leave() {
    gate.started()
    if (!s.out) return
    detach()
    s.out = undefined
    core.adopted()
  }
  const route: Route = {
    core,
    calls,
    track: lanes.track,
    reply,
    ack: (seq) => s.forwarder?.ack(seq),
  }
  const off = endpoint.onMessage((message) => {
    if (message.type !== 'ready') return receive(s, parts, route, message)
    if (!gate.announce(message.document)) return false
    release()
    return true
  })
  const offStart = endpoint.onDocumentStart(leave)
  return {
    /** `E++` follows: calls are answered at the epoch the realm still holds. */
    fence(shareSheet: ShareSheetFence = 'settle') {
      calls.fence(shareSheet)
      parts.reset()
      s.forwarder?.reset()
    },
    release,
    /** The owner's marker is being written: the adopted document receives nothing yet. */
    hold: () => s.out?.hold(),
    flush: () => s.out?.flush(),
    send: (body: Parameters<Outbound['send']>[0]) => s.out?.send(body),
    enqueue,
    /** The adopted document, or null while none is admitted. */
    document: () => s.out?.document ?? null,
    back: (): Extract<NativeToRealm, { type: 'back' }> | undefined =>
      s.out ? { ...s.out.stamp(), type: 'back' } : undefined,
    /** The adapter dropped its session listeners; a lane opened again subscribes again. */
    invalidated: () => lanes.clear(),
    /** Revoked (owner change): this document, even its `ready`, is refused from now on. */
    forget() {
      gate.spend()
      detach()
      s.out = undefined
    },
    dispose() {
      off()
      offStart()
      gate.clear()
      detach()
      s.out = undefined
    },
  }
}
export type RealmLink = ReturnType<typeof createRealmLink>
