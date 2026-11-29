import { randomUUID } from 'node:crypto'
import { vi } from 'vitest'
import type { MachineView } from '@phosphor/shared/control-api'
import {
  createBridgeReassembler,
  decodeNativeMessage,
  decodeRealmMessage,
  type NativeToRealm,
  type RealmToNative,
} from '@phosphor/shared/mobile-bridge'
import { CONTROL, TARGET, fakeFetch, nodeRandom, sessionBody } from '../../native/__fixtures__/auth'
import { enrolledHost, fakeSocketModule } from '../../native/__fixtures__/host'
import { createNativeSocketOpener } from '../../native/native-socket'
import { composeNativeRuntime } from '../../native/runtime'
import { createBroker, type BrokerDeps } from '../broker'
import type { RealmEndpoint } from '../wire'

function memoryStore() {
  const data = new Map<string, string>()
  return {
    getItem: async (key: string) => data.get(key) ?? null,
    setItem: async (key: string, value: string) => void data.set(key, value),
    deleteItem: async (key: string) => void data.delete(key),
  }
}
export function memoryPrefs(seed: Record<string, string> = {}) {
  const data = new Map(Object.entries(seed))
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  }
}

/** The machine directory entry Control would list for the generated Host. */
function directoryEntry(machine: { id: string; endpoint: string; keyFingerprint: string }) {
  const now = new Date().toISOString()
  return {
    ...machine,
    label: 'Fixture Host',
    hostname: 'fixture',
    platform: 'linux',
    arch: 'arm64',
    hostVersion: '1.0.0',
    enrolledAt: now,
    lastSeenAt: now,
    state: 'running',
    readiness: null,
    lanes: null,
  } satisfies MachineView
}

type Lifecycle = { on: boolean; listeners: Set<() => void> }
/** The real native runtime over fakes: no network, keychain, biometrics or push service. */
function fixtureRuntime(
  impl: typeof fetch,
  native: ReturnType<typeof fakeSocketModule>,
  lifecycle: Lifecycle,
) {
  return composeNativeRuntime({
    config: { controlUrl: CONTROL, supabase: TARGET, nativePush: false },
    fetch: impl,
    random: nodeRandom,
    secureStore: memoryStore(),
    openAuthSession: async (_url, redirect) => ({ type: 'success', url: `${redirect}&code=fx` }),
    socket: createNativeSocketOpener(native),
    lifecycle: {
      active: () => lifecycle.on,
      subscribe: (fn) => {
        lifecycle.listeners.add(fn)
        return () => lifecycle.listeners.delete(fn)
      },
    },
    localAuth: {
      enrolledLevel: async () => 'biometric-strong',
      authenticate: async () => ({ success: true }),
      foreground: () => true,
    },
    haptics: { selection: async () => {}, impact: async () => {}, notification: async () => {} },
    push: {
      permission: async () => 'granted',
      requestPermission: async () => 'granted',
      deviceToken: async () => ({
        platform: 'apns',
        token: 'a'.repeat(64),
        environment: 'development',
      }),
    },
    liveActivity: {
      supported: () => false,
      start: () => {
        throw new Error('unsupported')
      },
      existing: () => [],
      foreground: () => true,
      now: () => Date.now(),
    },
    clientLabel: 'Phosphor on iPhone',
    now: () => Date.now(),
  })
}

/** GoTrue PKCE and Control routes for one owner and one Host; every minted secret is kept. */
function fixtureControl(
  t: ReturnType<typeof enrolledHost>,
  owner: { ownerId: string; sessionId: string },
  clientId: string,
  secrets: string[],
) {
  return fakeFetch({
    [`POST ${TARGET.url}/auth/v1/token?grant_type=pkce`]: () => {
      const body = sessionBody({ userId: owner.ownerId, sessionId: owner.sessionId })
      secrets.push(body.access_token, body.refresh_token, body.provider_token)
      return { status: 200, body }
    },
    [`POST ${TARGET.url}/auth/v1/logout`]: () => ({ status: 204 }),
    [`POST ${CONTROL}/api/v1/clients`]: () => ({
      status: 200,
      body: { client: { id: clientId, label: 'Phosphor on iPhone' } },
    }),
    [`DELETE ${CONTROL}/api/v1/clients/${clientId}`]: () => ({ status: 204 }),
    [`GET ${CONTROL}/api/v1/machines`]: () => ({
      status: 200,
      body: { machines: [directoryEntry(t.machine)], serverTime: new Date().toISOString() },
    }),
    [`POST ${CONTROL}/api/v1/grants`]: () => {
      const grant = t.grant(clientId)
      secrets.push(grant.grant)
      return { status: 200, body: grant }
    },
  })
}

/**
 * Fake Control + GoTrue (route table) and one in-memory Host, behind the real native runtime.
 * `secrets` holds every credential the fixtures minted: none may ever reach the realm.
 */
export function brokerWorld(options: { prefs?: ReturnType<typeof memoryPrefs> } = {}) {
  const owner = { ownerId: randomUUID(), sessionId: randomUUID() }
  const clientId = randomUUID()
  const t = enrolledHost(owner)
  const secrets: string[] = []
  const lifecycle: Lifecycle = { on: true, listeners: new Set<() => void>() }
  const { impl, calls } = fixtureControl(t, owner, clientId, secrets)
  const native = fakeSocketModule((server) => t.host.attach(server))
  const runtime = fixtureRuntime(impl, native, lifecycle)
  const deps: BrokerDeps = {
    runtime,
    platform: 'linux',
    socket: createNativeSocketOpener(native),
    storage: options.prefs,
    device: { confirmOpen: async () => false, openUrl: async () => {} },
    approvals: {
      ops: async () => ({ status: 'denied', code: 'forbidden', text: 'Review on this phone.' }),
      dialog: async () => {},
    },
    opsGuard: { admitInvoke: () => ({ ok: true }) },
  }
  return {
    owner,
    clientId,
    t,
    runtime,
    deps,
    calls,
    secrets,
    setActive(on: boolean) {
      lifecycle.on = on
      for (const listener of [...lifecycle.listeners]) listener()
    },
    broker: (overrides: Partial<BrokerDeps> = {}) => createBroker({ ...deps, ...overrides }),
  }
}

type Body = RealmToNative extends infer T
  ? T extends RealmToNative
    ? Omit<T, 'v' | 'document' | 'epoch' | 'seq'>
    : never
  : never

/** One native text through the shared decoder; a part stream yields its message when whole. */
function decodeIncoming(parts: ReturnType<typeof createBridgeReassembler>, text: string) {
  const decoded = decodeNativeMessage(text)
  if (!decoded.ok) throw new Error(`bad native message: ${decoded.reason}`)
  if (decoded.message.type !== 'part') return decoded.message
  const whole = parts.push(decoded.message)
  if (whole && !whole.ok) throw new Error('bad stream')
  return whole ? (whole.message as NativeToRealm) : null
}

/**
 * The realm as the broker sees it over a RealmEndpoint: every wire text is decoded with the
 * shared decoders, parts are reassembled, events are acked at once (as the stub does).
 */
export function fakeRealm() {
  const wire: string[] = []
  const received: NativeToRealm[] = []
  const parts = createBridgeReassembler('to-realm')
  let handler: ((message: RealmToNative) => boolean) | undefined
  let document = `doc-${randomUUID()}`
  let seq = 0
  let epoch = 0
  const realm = {
    wire,
    received,
    get document() {
      return document
    },
    endpoint: {
      send: (message) => realm.receive(JSON.stringify(message)),
      post: (text) => realm.receive(text),
      onMessage(fn) {
        handler = fn
        return () => {
          if (handler === fn) handler = undefined
        }
      },
      clearStorage: vi.fn(async () => {}),
      reload: vi.fn(() => {}),
    } satisfies RealmEndpoint,
    receive(text: string) {
      wire.push(text)
      const message = decodeIncoming(parts, text)
      if (!message) return
      if (message.document !== document) return
      epoch = message.epoch
      received.push(message)
      if (message.type === 'events')
        queueMicrotask(() => realm.post({ type: 'ack', replyTo: message.seq }))
    },
    post(body: Body): boolean {
      const message = { v: 1, document, epoch, seq: ++seq, ...body }
      const decoded = decodeRealmMessage(JSON.stringify(message))
      if (!decoded.ok) throw new Error(`bad realm message: ${decoded.reason}`)
      return handler?.(decoded.message) ?? false
    },
    /** A new document: epoch 0, seq 1, then the broker's reply installs the epoch. */
    async ready() {
      document = `doc-${randomUUID()}`
      seq = 0
      epoch = 0
      received.length = 0
      seq = 1
      const message = { v: 1, document, epoch: 0, seq: 1, type: 'ready' } as const
      handler?.(message)
      return realm.result(1)
    },
    result(replyTo: number) {
      return vi.waitFor(
        () => {
          const found = received.find((m) => m.type === 'result' && m.replyTo === replyTo)
          if (!found || found.type !== 'result') throw new Error(`no result for ${replyTo}`)
          return found
        },
        { timeout: 3000 },
      )
    },
    async invoke(channel: string, ...args: unknown[]) {
      realm.post({ type: 'invoke', channel, args: args as never })
      return realm.result(seq)
    },
    events: (topic: string) =>
      received.flatMap((m) =>
        m.type === 'events' ? m.events.filter((e) => e.topic === topic) : [],
      ),
  }
  return realm
}
export type FakeRealm = ReturnType<typeof fakeRealm>
