import type { PhosphorApi } from '@phosphor/shared/ipc'
import {
  createBridgeReassembler,
  decodeRealmMessage,
  type NativeToRealm,
  type RealmToNative,
} from '@phosphor/shared/mobile-bridge'
import { encodeFrames } from '../../src/wire'
import { CHANGED_FILES, changedFile } from './fixture-changes'

type Body = NativeToRealm extends infer T
  ? T extends unknown
    ? Omit<T, 'v' | 'document' | 'epoch' | 'seq'>
    : never
  : never
type Listener = (event: { data: unknown }) => void

/** What the specs drive from outside the page. */
export interface FakeBrokerControl {
  back(): Promise<boolean>
  lifecycle(state: 'foreground' | 'background' | 'offline'): void
  invokes(): string[]
  /** The `type` of every `pi:command` the page sent, in order. */
  commands(): string[]
  /** Deliver a message out of sequence, as a broken bridge would. */
  breakSequence(): void
  /** Stream `count` stamped text deltas into the open lane, one every `intervalMs`. */
  stream(count: number, intervalMs: number): Promise<void>
}

/** Answered here, not by the fake Host, which serves no workspace reads: a lane's Changes. */
const LOCAL: Record<string, (args: unknown[]) => unknown> = {
  'git:statusMap': () => CHANGED_FILES,
  'git:showFileAt': (args) => changedFile(String(args[2]), 'head'),
  'fs:readFile': (args) => changedFile(String(args[0]).split('/').slice(2).join('/'), 'work'),
}
const TOPICS = ['account', 'machines', 'hosts', 'hostResource', 'attention', 'routines'] as const
const LISTEN = {
  account: 'onAccountChanged',
  machines: 'onMachinesChanged',
  hosts: 'onHostsChanged',
  hostResource: 'onHostResourceChanged',
  attention: 'onHostAttention',
  routines: 'onRoutinesChanged',
} as const satisfies Record<(typeof TOPICS)[number], keyof PhosphorApi>

/** One assistant turn of stamped deltas `⟦n@t⟧` (the latency bench's markers), then its end. */
async function streamStampedTurn(
  event: (value: unknown) => void,
  { count, intervalMs }: { count: number; intervalMs: number },
) {
  let text = ''
  event({ type: 'agent_start' })
  for (let n = 0; n < count; n++) {
    const delta = `⟦${n}@${Date.now()}⟧ `
    text += delta
    event({
      type: 'message_update',
      assistantMessageEvent: { type: 'text_delta', contentIndex: 0, delta },
    })
    await new Promise((resolve) => setTimeout(resolve, intervalMs))
  }
  const message = { role: 'assistant', content: [{ type: 'text', text }], timestamp: Date.now() }
  event({ type: 'message_end', message })
  event({ type: 'agent_end', messages: [message] })
}

/** The account, machine and Host topics the broker publishes to the realm. */
function forwardTopics(api: PhosphorApi, emit: (topic: string, args: unknown[]) => void) {
  for (const topic of TOPICS)
    (api[LISTEN[topic]] as (fn: (...args: unknown[]) => void) => void)((...args) =>
      emit(topic, args),
    )
}

/** JSON has no `undefined`: a void result is `null` on the wire. */
const json = (value: unknown) => (value === undefined ? null : structuredClone(value))

/**
 * A stand-in for the native broker inside the test page, behind the Android relay object
 * the realm entry looks for. It forwards admitted invokes to the trusted remote adapter
 * and its events back over bridge v1, and records what it was asked.
 */
export function installFakeBroker(api: PhosphorApi): FakeBrokerControl {
  const listeners = new Set<Listener>()
  const parts = createBridgeReassembler('to-native')
  const asked: string[] = []
  const commands: string[] = []
  const lanes = new Set<string>()
  let backs = new Map<number, (handled: boolean) => void>()
  let document = ''
  let epoch = 1
  let seq = 0

  function send(body: Body): number {
    const envelope = { v: 1 as const, document, epoch, seq: seq + 1, ...body }
    const frames = encodeFrames(envelope)
    seq += frames.length
    // Native delivery is asynchronous: never inside the page's own post.
    queueMicrotask(() => frames.forEach((data) => listeners.forEach((l) => l({ data }))))
    return envelope.seq
  }
  const emit = (topic: string, args: unknown[]) =>
    document && send({ type: 'events', events: [{ topic, args: args.map(json) as never }] })

  async function invoke(message: Extract<RealmToNative, { type: 'invoke' }>) {
    asked.push(message.channel)
    if (message.channel === 'pi:command') commands.push(String(Object(message.args[1]).type))
    try {
      const local = LOCAL[message.channel]
      const call = api.invoke as (channel: string, ...args: unknown[]) => Promise<unknown>
      const value = local ? local(message.args) : await call(message.channel, ...message.args)
      const opened = (value as { sessionId?: unknown } | null)?.sessionId
      if (typeof opened === 'string' && !lanes.has(opened)) {
        lanes.add(opened)
        api.onSessionPush(opened, (push) => emit(`pi:event:${opened}`, [push]))
      }
      send({ type: 'result', replyTo: message.seq, status: 'ok', value: json(value) as never })
    } catch (error) {
      const text = error instanceof Error ? error.message : 'Failed.'
      send({ type: 'result', replyTo: message.seq, status: 'error', message: text })
    }
  }

  function receive(text: string) {
    const decoded = decodeRealmMessage(text)
    if (!decoded.ok) throw new Error(`Realm sent ${decoded.reason}`)
    let message = decoded.message
    if (message.type === 'part') {
      const whole = parts.push(message)
      if (!whole?.ok) return
      message = whole.message as RealmToNative
    }
    if (message.type === 'ready') {
      ;[document, seq, backs] = [message.document, 0, new Map()]
      send({ type: 'result', replyTo: 1, status: 'ok', value: { platform: 'linux' } })
    } else if (message.type === 'invoke') void invoke(message)
    else if (message.type === 'back.result') backs.get(message.replyTo)?.(message.handled)
  }

  forwardTopics(api, emit)
  ;(window as unknown as { PhosphorRealm: unknown }).PhosphorRealm = {
    postMessage: (text: string) => queueMicrotask(() => receive(text)),
    addEventListener: (_: 'message', listener: Listener) => listeners.add(listener),
    removeEventListener: (_: 'message', listener: Listener) => listeners.delete(listener),
  }
  return {
    back: () => new Promise((resolve) => backs.set(send({ type: 'back' }), resolve)),
    lifecycle(state) {
      epoch++
      send({ type: 'lifecycle', state })
    },
    invokes: () => [...asked],
    commands: () => [...commands],
    breakSequence() {
      seq++
      send({ type: 'back' })
    },
    stream(count, intervalMs) {
      const [lane] = lanes
      if (!lane) return Promise.reject(new Error('No open lane'))
      return streamStampedTurn((event) => emit(`pi:event:${lane}`, [{ kind: 'event', event }]), {
        count,
        intervalMs,
      })
    },
  }
}
