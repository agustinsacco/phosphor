import { randomUUID } from 'node:crypto'
import { expect, vi } from 'vitest'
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
import { REALM_NO_OWNER, REALM_OWNER_KEY, createBroker, type BrokerDeps } from '../broker'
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

/** What the fake Control serves; tests change it between calls. */
export interface ControlState {
  secrets: string[]
  directory: MachineView[]
  /** Answer this many directory reads with 401, as an expired access token would get. */
  unauthorized: number
  /** Every Control and GoTrue request waits for this; replace it to hold one in flight. */
  gate: Promise<void>
}

/** GoTrue PKCE and Control routes for one owner and one Host; every minted secret is kept. */
function fixtureControl(
  t: ReturnType<typeof enrolledHost>,
  owner: { ownerId: string; sessionId: string },
  clientId: string,
  state: ControlState,
) {
  const session = () => {
    const body = sessionBody({ userId: owner.ownerId, sessionId: owner.sessionId })
    state.secrets.push(body.access_token, body.refresh_token, body.provider_token)
    return { status: 200, body }
  }
  const { impl, calls } = fakeFetch({
    [`POST ${TARGET.url}/auth/v1/token?grant_type=pkce`]: session,
    [`POST ${TARGET.url}/auth/v1/token?grant_type=refresh_token`]: session,
    [`POST ${TARGET.url}/auth/v1/logout?scope=local`]: () => ({ status: 204 }),
    [`POST ${CONTROL}/api/v1/clients`]: () => ({
      status: 200,
      body: { client: { id: clientId, label: 'Phosphor on iPhone' } },
    }),
    [`DELETE ${CONTROL}/api/v1/clients/${clientId}`]: () => ({ status: 204 }),
    [`GET ${CONTROL}/api/v1/machines`]: () =>
      state.unauthorized-- > 0
        ? { status: 401, body: { error: { code: 'unauthenticated', message: 'expired' } } }
        : {
            status: 200,
            body: { machines: state.directory, serverTime: new Date().toISOString() },
          },
    [`POST ${CONTROL}/api/v1/grants`]: () => {
      const grant = t.grant(clientId)
      state.secrets.push(grant.grant)
      return { status: 200, body: grant }
    },
  })
  const held: typeof fetch = async (input, init) => {
    await state.gate
    return impl(input, init)
  }
  return { impl: held, calls }
}

/**
 * Fake Control + GoTrue (route table) and one in-memory Host, behind the real native runtime.
 * `secrets` holds every credential the fixtures minted: none may ever reach the realm.
 */
export function brokerWorld(options: { prefs?: ReturnType<typeof memoryPrefs> } = {}) {
  const owner = { ownerId: randomUUID(), sessionId: randomUUID() }
  const clientId = randomUUID()
  const t = enrolledHost(owner)
  const control: ControlState = {
    secrets: [],
    directory: [directoryEntry(t.machine)],
    unauthorized: 0,
    gate: Promise.resolve(),
  }
  const clock = { now: Date.now() }
  const lifecycle: Lifecycle = { on: true, listeners: new Set<() => void>() }
  const { impl, calls } = fixtureControl(t, owner, clientId, control)
  const native = fakeSocketModule((server) => t.host.attach(server))
  /** Native socket ids in dial order, so a test can drop one as the OS would. */
  const sockets: string[] = []
  const connect = native.connect.bind(native)
  native.connect = (id, url, max) => {
    sockets.push(id)
    connect(id, url, max)
  }
  const runtime = fixtureRuntime(impl, native, lifecycle)
  const deps: BrokerDeps = {
    runtime,
    platform: 'linux',
    socket: createNativeSocketOpener(native),
    // A clean install's tag: tests that need absent or foreign tags pass their own.
    storage: options.prefs ?? memoryPrefs({ [REALM_OWNER_KEY]: REALM_NO_OWNER }),
    now: () => clock.now,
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
    control,
    secrets: control.secrets,
    native,
    sockets,
    clock,
    /** Control and GoTrue requests after the first `from` calls, as `METHOD path`. */
    requests: (from = 0) =>
      calls.slice(from).map((c) => `${c.init.method ?? 'GET'} ${new URL(c.url).pathname}`),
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

/** The broker installs an epoch only with these, as the realm wire admits them. */
const installsEpoch = (message: NativeToRealm) =>
  message.type === 'lifecycle' ||
  message.type === 'authority-changed' ||
  (message.type === 'result' && message.replyTo === 1)

/**
 * The realm as the broker sees it over a RealmEndpoint, with the real realm wire's rules
 * (apps/mobile/webview): the shared decoders, reassembled parts, exact native seq, and an
 * epoch installed only by the broker's control messages. A wire failure stops the realm, as the
 * real one does. Events are acked right after delivery, as the stub does.
 */
export function fakeRealm() {
  const wire: string[] = []
  const received: NativeToRealm[] = []
  /** Every delivered message of every document, for canary checks on reassembled text. */
  const history: NativeToRealm[] = []
  const failures: string[] = []
  const starts = new Set<() => void>()
  let parts = createBridgeReassembler('to-realm')
  let handler: ((message: RealmToNative) => boolean) | undefined
  let document = `doc-${randomUUID()}`
  let seq = 0
  let nativeSeq = 0
  let epoch = 0
  const realm = {
    wire,
    received,
    history,
    failures,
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
      onDocumentStart(fn) {
        starts.add(fn)
        return () => starts.delete(fn)
      },
      clearStorage: vi.fn(async () => {}),
      /** A reload starts a new native document, whose page then posts `ready`. */
      reload: vi.fn(() => queueMicrotask(() => realm.navigate())),
    } satisfies RealmEndpoint,
    receive(text: string) {
      wire.push(text)
      if (failures.length) return
      try {
        const decoded = decodeNativeMessage(text)
        if (!decoded.ok) throw new Error(`bad native message: ${decoded.reason}`)
        const raw = decoded.message
        if (raw.document !== document) return
        if (raw.seq !== nativeSeq + 1) throw new Error(`native seq gap at ${raw.seq}`)
        nativeSeq = raw.seq
        let message: NativeToRealm = raw
        if (raw.type === 'part') {
          const whole = parts.push(raw)
          if (!whole) return
          if (!whole.ok) throw new Error(`bad stream: ${whole.reason}`)
          message = whole.message as NativeToRealm
        }
        if (installsEpoch(message)) epoch = message.epoch
        else if (message.epoch !== epoch) return
        received.push(message)
        history.push(message)
        if (message.type === 'events')
          queueMicrotask(() => realm.post({ type: 'ack', replyTo: message.seq }))
      } catch (error) {
        failures.push(error instanceof Error ? error.message : String(error))
      }
    },
    /** Post as the page; `at` overrides the stamp's epoch, as a page that missed a fence. */
    post(body: Body, at = epoch): boolean {
      const message = { v: 1, document, epoch: at, seq: ++seq, ...body }
      const decoded = decodeRealmMessage(JSON.stringify(message))
      if (!decoded.ok) throw new Error(`bad realm message: ${decoded.reason}`)
      return handler?.(decoded.message) ?? false
    },
    /** The native view started a new top-level document (Android onPageStarted, iOS commit). */
    start() {
      for (const listener of [...starts]) listener()
    },
    /** A new native document whose page posts `ready`. */
    navigate() {
      realm.start()
      return realm.announce()
    },
    /** The current page posts a fresh `ready`, with no new native document behind it. */
    announce() {
      document = `doc-${randomUUID()}`
      parts = createBridgeReassembler('to-realm')
      seq = 1
      nativeSeq = 0
      epoch = 0
      received.length = 0
      return handler?.({ v: 1, document, epoch: 0, seq: 1, type: 'ready' }) ?? false
    },
    /** A new document: epoch 0, seq 1, then the broker's reply installs the epoch. */
    async ready() {
      realm.navigate()
      return realm.result(1)
    },
    result(replyTo: number, timeout = 3000) {
      return vi.waitFor(
        () => {
          const found = received.find((m) => m.type === 'result' && m.replyTo === replyTo)
          if (!found || found.type !== 'result') throw new Error(`no result for ${replyTo}`)
          return found
        },
        { timeout },
      )
    },
    seq: () => seq,
    /** Post an invoke now; the result arrives later. */
    send(channel: string, ...args: unknown[]) {
      realm.post({ type: 'invoke', channel, args: args as never })
      return seq
    },
    async invoke(channel: string, ...args: unknown[]) {
      return realm.result(realm.send(channel, ...args))
    },
    events: (topic: string) =>
      received.flatMap((m) =>
        m.type === 'events' ? m.events.filter((e) => e.topic === topic) : [],
      ),
  }
  return realm
}
export type FakeRealm = ReturnType<typeof fakeRealm>

type World = ReturnType<typeof brokerWorld>

/** A first document, then the native sign-in until this install's client is registered. */
export async function signedIn(world: World, realm: FakeRealm) {
  await realm.ready()
  await vi.waitFor(() => expect(world.runtime.account.state().status).toBe('signed-out'))
  // The current document is admitted once its owner's page storage is settled.
  await realm.result(1)
  expect(await realm.invoke('account:signIn')).toMatchObject({ status: 'ok' })
  await vi.waitFor(() => expect(world.runtime.account.session()?.clientId).toBe(world.clientId))
}

/** Waits until the realm's snapshot shows the fixture Host ready. */
export async function readyHost(world: World, realm: FakeRealm) {
  await vi.waitFor(
    async () => {
      const result = await realm.invoke('hosts:snapshot')
      expect(result.type === 'result' && result.status === 'ok' && result.value).toMatchObject({
        [world.t.machine.id]: { state: 'ready' },
      })
    },
    { timeout: 4000, interval: 25 },
  )
}

/** A promise the test settles by hand. */
export function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

/** A broker over `world` with one connected fake realm; `cleanups` runs after the test. */
export function startBroker(cleanups: (() => void)[], world = brokerWorld()) {
  const broker = world.broker()
  const realm = fakeRealm()
  const disconnect = broker.connect(realm.endpoint)
  cleanups.push(world.t.host.stop, () => broker.dispose(), disconnect)
  return { world, broker, realm }
}

export const tick = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms))
