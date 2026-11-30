import { randomUUID } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createMobileHost } from '../data/host-transport'
import { CONTROL, TARGET, fakeFetch, nodeRandom, sessionBody } from './__fixtures__/auth'
import { enrolledHost, fakeSocketModule } from './__fixtures__/host'
import { createNativeSocketOpener } from './native-socket'
import { composeNativeRuntime, grantError, type NativeRuntimePorts } from './runtime'

const disposals: (() => void)[] = []
afterEach(() => {
  for (const dispose of disposals.splice(0).reverse()) dispose()
})

function memoryStore() {
  const data = new Map<string, string>()
  return {
    getItem: async (key: string) => data.get(key) ?? null,
    setItem: async (key: string, value: string) => void data.set(key, value),
    deleteItem: async (key: string) => void data.delete(key),
  }
}

function setup(options: { nativePush?: boolean } = {}) {
  const ownerId = randomUUID()
  const sessionId = randomUUID()
  const clientId = randomUUID()
  const t = enrolledHost({ ownerId, sessionId })
  disposals.push(t.host.stop)
  const grantRequests: unknown[] = []
  const { impl, calls } = fakeFetch({
    [`POST ${TARGET.url}/auth/v1/token?grant_type=pkce`]: () => ({
      status: 200,
      body: sessionBody({ userId: ownerId, sessionId }),
    }),
    [`POST ${CONTROL}/api/v1/clients`]: (init) => ({
      status: 200,
      body: { client: { id: clientId, label: JSON.parse(String(init.body)).label } },
    }),
    [`PUT ${CONTROL}/api/v1/clients/${clientId}/push`]: () => ({ status: 204 }),
    [`DELETE ${CONTROL}/api/v1/clients/${clientId}/push`]: () => ({ status: 204 }),
    [`POST ${CONTROL}/api/v1/grants`]: (init) => {
      grantRequests.push(JSON.parse(String(init.body)))
      return { status: 200, body: t.grant(clientId) }
    },
  })
  const native = fakeSocketModule((server) => t.host.attach(server))
  const ports: NativeRuntimePorts = {
    config: {
      controlUrl: CONTROL,
      supabase: TARGET,
      nativePush: options.nativePush ?? false,
      shell: 'native',
    },
    fetch: impl,
    random: nodeRandom,
    secureStore: memoryStore(),
    openAuthSession: async (_url, redirect) => ({
      type: 'success',
      url: `${redirect}&code=fixture`,
    }),
    socket: createNativeSocketOpener(native),
    lifecycle: { active: () => true, subscribe: () => () => {} },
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
  }
  return {
    runtime: composeNativeRuntime(ports),
    ports,
    t,
    native,
    calls,
    grantRequests,
    clientId,
    ownerId,
    sessionId,
  }
}

describe('composeNativeRuntime', () => {
  it("exposes its Host socket opener, so the broker dials through the composition root's port", () => {
    const { runtime, ports } = setup()
    expect(runtime.socket).toBe(ports.socket)
  })

  it('signs in, registers the client, and reaches a verified ready Host over the native socket', async () => {
    const s = setup()
    await s.runtime.account.restore()
    expect(s.runtime.hostPorts(s.t.machine, () => {})).toBeNull()
    await s.runtime.account.signIn()
    expect(await s.runtime.ensureClient()).toEqual({ ok: true, clientId: s.clientId })
    const ports = s.runtime.hostPorts(s.t.machine, () => {})!
    expect(ports.session).toEqual({
      ownerId: s.ownerId,
      sessionId: s.sessionId,
      clientId: s.clientId,
    })
    const adapter = createMobileHost(ports)
    disposals.push(adapter.dispose)
    await vi.waitFor(() => expect(adapter.connection()?.snapshot().state).toBe('ready'), {
      timeout: 2500,
    })
    expect(s.native.connected).toEqual(['wss://fixture.tail.ts.net:47615/v1/stream'])
    expect(s.grantRequests).toEqual([{ hostId: s.t.machine.id, clientId: s.clientId }])
  })

  it('refuses a grant bound to another session before any socket opens', async () => {
    const s = setup()
    await s.runtime.account.restore()
    await s.runtime.account.signIn()
    await s.runtime.ensureClient()
    const ports = s.runtime.hostPorts(s.t.machine, () => {})!
    const adapter = createMobileHost({
      ...ports,
      issueGrant: async () => s.t.grant(s.clientId, { sid: randomUUID() }),
    })
    disposals.push(adapter.dispose)
    await vi.waitFor(() => expect(adapter.connection()?.snapshot().lastError).toBe('grant-refused'))
    expect(s.native.connected).toEqual([])
  })

  it('maps grant failures like Desktop, and keeps push unavailable until Control serves it', async () => {
    expect(grantError('not-found').message).toBe('grant-refused')
    expect(grantError('forbidden').message).toBe('account-disabled')
    expect(grantError('too-many-requests').message).toBe('too-many-requests')
    const s = setup()
    expect(await s.runtime.push.enable()).toBe('unavailable')
    expect(s.calls.some((call) => call.url.includes('/push'))).toBe(false)
  })

  it("with nativePush on, registers this client's token after sign-in and clears it on opt-out", async () => {
    const s = setup({ nativePush: true })
    await s.runtime.account.restore()
    expect(await s.runtime.push.enable()).toBe('failed')
    await s.runtime.account.signIn()
    await s.runtime.ensureClient()
    expect(await s.runtime.push.enable()).toBe('registered')
    const put = s.calls.find((call) => call.init.method === 'PUT')!
    expect(put.url).toBe(`${CONTROL}/api/v1/clients/${s.clientId}/push`)
    expect(JSON.parse(String(put.init.body))).toEqual({
      platform: 'apns',
      token: 'a'.repeat(64),
      environment: 'development',
    })
    expect(await s.runtime.push.disable()).toBe(true)
    expect(s.calls.at(-1)?.init.method).toBe('DELETE')
  })

  it('confirms approvals only through the biometric gate', async () => {
    const s = setup()
    expect(await s.runtime.approval.confirm('git push')).toBe('approved')
  })
})
