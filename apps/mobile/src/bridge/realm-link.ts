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

/** What one document's link needs from the broker. */
export interface LinkCore {
  epoch(): number
  platform: PhosphorPlatform
  /** Admit and run one invoke. `dispatched` is called once the trusted adapter has it. */
  invoke(channel: string, args: unknown[], dispatched: () => void): Promise<InvokeOutcome>
  /** Subscribe this document to the forwarded global topics. */
  subscribe(enqueue: (topic: string, args: unknown[]) => void): () => void
  onSessionPush(handle: string, listener: (push: unknown) => void): () => void
  review(ref: ApprovalRef): Promise<string>
  effect(effect: DeviceEffect): Promise<void>
  /** A new document announced itself; the broker fences the previous one first. */
  adopted(): void
}

export const NOT_SENT = 'Not sent: the phone was offline or in the background.'
export const NOT_CONFIRMED = 'Not confirmed. Check the lane before retrying.'
const BUSY = 'Too many requests at once. Try again.'
type Reply = (replyTo: number, outcome: InvokeOutcome) => void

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

/** At most 16 calls in flight; a fence answers every one, and late settlements are dropped. */
function callWindow(core: LinkCore, reply: Reply, track: ReturnType<typeof laneWatch>['track']) {
  const calls = new Map<number, { dispatched: boolean }>()
  return {
    invoke(seq: number, channel: string, args: unknown[]) {
      if (calls.size >= MOBILE_BRIDGE_LIMITS.calls)
        return reply(seq, { status: 'not-sent', message: BUSY })
      const call = { dispatched: false }
      calls.set(seq, call)
      const settle = (outcome: InvokeOutcome) => {
        if (calls.get(seq) !== call) return
        calls.delete(seq)
        if (outcome.status === 'ok') track(channel, args, outcome.value)
        reply(seq, outcome)
      }
      core
        .invoke(channel, args, () => {
          call.dispatched = true
        })
        .then(settle, (error: unknown) =>
          settle({ status: 'error', message: error instanceof Error ? error.message : 'Failed.' }),
        )
    },
    /** Every fence (`E++`): dispatched calls are unknown, queued ones were never sent. */
    fence() {
      const settled = [...calls]
      calls.clear()
      for (const [seq, call] of settled)
        reply(
          seq,
          call.dispatched
            ? { status: 'unknown', message: NOT_CONFIRMED }
            : { status: 'not-sent', message: NOT_SENT },
        )
    },
  }
}

interface Route {
  core: LinkCore
  calls: ReturnType<typeof callWindow>
  reply: Reply
  answer(seq: number, work: Promise<unknown>): void
  ack(seq: number): void
}

/** A fenced message from the current document; returns whether its epoch was current. */
function dispatchMessage(r: Route, message: RealmToNative, streamed: boolean): boolean {
  const current = message.epoch === r.core.epoch()
  if (message.type === 'invoke') {
    if (current) r.calls.invoke(message.seq, message.channel, message.args)
    else r.reply(message.seq, { status: 'not-sent', message: NOT_SENT })
  } else if (message.type === 'approval.review') {
    if (current) r.answer(message.seq, r.core.review(message.ref))
    else r.reply(message.seq, { status: 'ok', value: 'cancelled' })
  } else if (message.type === 'ack') {
    if (current) r.ack(message.replyTo)
  } else if (message.type === 'device.effect') {
    if (current) r.answer(message.seq, r.core.effect(message.effect))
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
        : { type: 'result', replyTo, status: outcome.status, message: outcome.message },
    )
    if (sent === 0)
      s.out?.send({ type: 'result', replyTo, status: 'error', message: STREAM_TOO_LARGE })
  }
}

/**
 * One realm document over one endpoint: STATE.md fencing (document, epoch, seq), the call
 * window, event forwarding and the lane topics this document opened.
 */
export function createRealmLink(endpoint: RealmEndpoint, core: LinkCore) {
  const s: Session = { lastSeq: 0, offGlobal: () => {} }
  const parts = createBridgeReassembler('to-native')
  const reply = replier(s)
  const enqueue = (topic: string, args: unknown[]) => s.forwarder?.enqueue(topic, args)
  const lanes = laneWatch(core, enqueue)
  const calls = callWindow(core, reply, lanes.track)
  const answer = (seq: number, work: Promise<unknown>) =>
    void work.then(
      (value) => reply(seq, { status: 'ok', value }),
      () => reply(seq, { status: 'error', message: 'Unavailable on this phone.' }),
    )
  /** T10: the realm fell behind. The queue was dropped; every open lane rehydrates. */
  function overflow() {
    for (const handle of lanes.handles()) enqueue(laneTopic(handle), [{ kind: 'resync' }])
    enqueue('hosts', [])
  }
  function detach() {
    s.offGlobal()
    s.offGlobal = () => {}
    lanes.clear()
    s.forwarder?.stop()
    s.forwarder = undefined
    parts.reset()
  }
  function adopt(document: string) {
    core.adopted()
    detach()
    s.lastSeq = 1
    const out = (s.out = createOutbound(endpoint, document, core.epoch))
    s.forwarder = createForwarder({ post: (fields) => out.send({} as never, fields), overflow })
    s.offGlobal = core.subscribe(enqueue)
    reply(1, { status: 'ok', value: { platform: core.platform, epoch: core.epoch() } })
  }
  const route = { core, calls, reply, answer, ack: (seq: number) => s.forwarder?.ack(seq) }
  const dispatch = (message: RealmToNative, streamed: boolean) =>
    dispatchMessage(route, message, streamed)
  function handle(message: RealmToNative): boolean {
    if (message.type === 'ready') {
      adopt(message.document)
      return true
    }
    if (!s.out || message.document !== s.out.document) return false
    // Every wire message, each part included, takes the next seq; a reassembled message shares
    // its first part's seq and is not counted again.
    if (message.seq !== s.lastSeq + 1) return false
    s.lastSeq = message.seq
    if (message.type !== 'part') return dispatch(message, false)
    const done = parts.push(message)
    if (done?.ok) return dispatch(done.message as RealmToNative, true)
    return !done
  }
  const off = endpoint.onMessage(handle)
  return {
    fence() {
      calls.fence()
      parts.reset()
    },
    send: (body: Parameters<Outbound['send']>[0]) => s.out?.send(body),
    enqueue,
    back: (): Extract<NativeToRealm, { type: 'back' }> | undefined =>
      s.out ? { ...s.out.stamp(), type: 'back' } : undefined,
    /** The document is gone (owner change): nothing more crosses to it. */
    forget() {
      detach()
      s.out = undefined
    },
    dispose() {
      off()
      detach()
      s.out = undefined
    },
  }
}
export type RealmLink = ReturnType<typeof createRealmLink>
