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
  /** Stream `count` stamped text deltas into the last opened lane, one every `intervalMs`. */
  stream(count: number, intervalMs: number): Promise<void>
  /** Background past the broker's grace: only app and account rows run, then the pool suspends. */
  suspend(): void
  /**
   * Foreground again: rows run and the directory is read before any dial. `late`: the OS froze
   * the grace timer, so the pool suspends only now, after the foreground (`suspend.ts`).
   */
  resume(options?: { late?: boolean }): Promise<void>
  /** Network latency of each later directory read and Host dial. */
  latency(ms: number): void
}

/** What the test entry's trusted half does where the broker's suspension would act. */
export interface FakeBrokerPorts {
  /** The broker's suspension of its Host pool (`suspend.ts`). */
  suspend(): void
  /** The broker's fresh directory read on a late foreground. */
  readDirectory(): Promise<unknown>
  latency(ms: number): void
  /** Extra page reads answered here, as `LOCAL` is. */
  local?: Record<string, (args: unknown[]) => unknown>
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

/** A realm message, once whole (parts are reassembled first); undefined while a stream is open. */
function wholeMessage(parts: ReturnType<typeof createBridgeReassembler>, text: string) {
  const decoded = decodeRealmMessage(text)
  if (!decoded.ok) throw new Error(`Realm sent ${decoded.reason}`)
  if (decoded.message.type !== 'part') return decoded.message
  const whole = parts.push(decoded.message)
  return whole?.ok ? (whole.message as RealmToNative) : undefined
}

/** Each lane the page opens forwards its pushes; the last one opened is where a stream goes. */
function watchLanes(api: PhosphorApi, emit: (topic: string, args: unknown[]) => void) {
  const watched = new Set<string>()
  let current: string | undefined
  return {
    adopt(value: unknown) {
      const opened = (value as { sessionId?: unknown } | null)?.sessionId
      if (typeof opened !== 'string') return
      current = opened
      if (watched.has(opened)) return
      watched.add(opened)
      api.onSessionPush(opened, (push) => emit(`pi:event:${opened}`, [push]))
    },
    current: () => current,
  }
}

type LifecycleState = Parameters<FakeBrokerControl['lifecycle']>[0]

/** The broker's lifecycle edges and its suspension of the Host pool, as the specs drive them. */
function lifecycleControls(post: (state: LifecycleState) => void, ports: FakeBrokerPorts) {
  return {
    lifecycle: post,
    suspend() {
      post('background')
      ports.suspend()
    },
    async resume(options?: { late?: boolean }) {
      post('foreground')
      if (options?.late) ports.suspend()
      await ports.readDirectory()
    },
    latency: (ms: number) => ports.latency(ms),
  }
}

/**
 * A stand-in for the native broker inside the test page, behind the Android relay object
 * the realm entry looks for. It forwards admitted invokes to the trusted remote adapter
 * and its events back over bridge v1, and records what it was asked.
 */
export function installFakeBroker(api: PhosphorApi, ports: FakeBrokerPorts): FakeBrokerControl {
  const listeners = new Set<Listener>()
  const parts = createBridgeReassembler('to-native')
  const asked: string[] = []
  const commands: string[] = []
  let backs = new Map<number, (handled: boolean) => void>()
  // The admitted document, its epoch, the last seq sent, and whether the app is foreground.
  let [document, epoch, seq, active] = ['', 1, 0, true]
  const local = { ...LOCAL, ...ports.local }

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
  const lanes = watchLanes(api, emit)

  async function invoke(message: Extract<RealmToNative, { type: 'invoke' }>) {
    asked.push(message.channel)
    if (message.channel === 'pi:command') commands.push(String(Object(message.args[1]).type))
    // The broker's router: only account and device-local rows run while backgrounded.
    if (!active && !/^(app|account):/.test(message.channel)) {
      send({ type: 'result', replyTo: message.seq, status: 'not-sent', message: 'Not sent.' })
      return
    }
    try {
      const read = local[message.channel]
      const call = api.invoke as (channel: string, ...args: unknown[]) => Promise<unknown>
      const value = read ? await read(message.args) : await call(message.channel, ...message.args)
      lanes.adopt(value)
      send({ type: 'result', replyTo: message.seq, status: 'ok', value: json(value) as never })
    } catch (error) {
      const text = error instanceof Error ? error.message : 'Failed.'
      send({ type: 'result', replyTo: message.seq, status: 'error', message: text })
    }
  }

  function receive(text: string) {
    const message = wholeMessage(parts, text)
    if (message?.type === 'ready') {
      ;[document, seq, backs] = [message.document, 0, new Map()]
      send({ type: 'result', replyTo: 1, status: 'ok', value: { platform: 'linux' } })
    } else if (message?.type === 'invoke') void invoke(message)
    else if (message?.type === 'back.result') backs.get(message.replyTo)?.(message.handled)
  }

  forwardTopics(api, emit)
  ;(window as unknown as { PhosphorRealm: unknown }).PhosphorRealm = {
    postMessage: (text: string) => queueMicrotask(() => receive(text)),
    addEventListener: (_: 'message', listener: Listener) => listeners.add(listener),
    removeEventListener: (_: 'message', listener: Listener) => listeners.delete(listener),
  }
  return {
    back: () => new Promise((resolve) => backs.set(send({ type: 'back' }), resolve)),
    ...lifecycleControls((state) => {
      active = state === 'foreground'
      epoch++
      send({ type: 'lifecycle', state })
    }, ports),
    invokes: () => [...asked],
    commands: () => [...commands],
    breakSequence() {
      seq++
      send({ type: 'back' })
    },
    stream(count, intervalMs) {
      const lane = lanes.current()
      if (!lane) return Promise.reject(new Error('No open lane'))
      return streamStampedTurn((event) => emit(`pi:event:${lane}`, [{ kind: 'event', event }]), {
        count,
        intervalMs,
      })
    },
  }
}
