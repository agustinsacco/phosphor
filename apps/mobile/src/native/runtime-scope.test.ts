import { randomUUID } from 'node:crypto'
import { expect, it, vi } from 'vitest'
import { CONTROL, TARGET, fakeFetch, nodeRandom, sessionBody } from './__fixtures__/auth'
import { composeNativeRuntime, type NativeRuntimePorts } from './runtime'

// Deliberately reuse the SID on re-login: a matching JWT subject/SID pair is not a generation.
it.each([true, false])(
  'late registration, 401 and push cannot cross logout (same account: %s)',
  async (same) => {
    let owner = randomUUID()
    const sid = randomUUID(),
      id = randomUUID()
    const gate = Promise.withResolvers<void>()
    const token = vi.fn(async () => {
      await gate.promise
      return { platform: 'fcm' as const, token: 'a'.repeat(64) }
    })
    const { impl, calls } = fakeFetch({
      [`POST ${TARGET.url}/auth/v1/token?grant_type=pkce`]: () => ({
        status: 200,
        body: sessionBody({ userId: owner, sessionId: sid }),
      }),
      [`POST ${CONTROL}/api/v1/clients`]: () => ({
        status: 200,
        body: { client: { id, label: 'Phone' } },
      }),
      [`GET ${CONTROL}/api/v1/machines`]: () => ({ status: 401 }),
    })
    const pending = vi.fn(async () => gate.promise)
    const ports: NativeRuntimePorts = {
      config: { controlUrl: CONTROL, supabase: TARGET, nativePush: true, shell: 'native' },
      fetch: async (url, init) => {
        if (String(url).startsWith(CONTROL)) await pending()
        return impl(url, init)
      },
      random: nodeRandom,
      secureStore: emptyVault,
      openAuthSession: async (_, url) => ({ type: 'success', url: url + '&code=test' }),
      socket: async () => {
        throw Error()
      },
      lifecycle: { active: () => true, subscribe: () => () => {} },
      localAuth: {
        foreground: () => true,
        authenticate: async () => ({ success: false }),
        enrolledLevel: async () => 'none',
      },
      haptics: { impact: async () => {}, notification: async () => {}, selection: async () => {} },
      push: {
        deviceToken: token,
        permission: async () => 'granted',
        requestPermission: async () => 'granted',
      },
      liveActivity: {
        existing: () => [],
        supported: () => false,
        foreground: () => true,
        now: Date.now,
        start: () => {
          throw Error()
        },
      },
      clientLabel: 'Phone',
      now: Date.now,
    }
    const rt = composeNativeRuntime(ports)
    await rt.account.restore()
    await rt.account.signIn()
    const scope = rt.scope()
    const registration = scope.ensureClient(),
      directory = scope.control.machines(),
      push = scope.push.enable()
    await vi.waitFor(() => expect(pending).toHaveBeenCalledTimes(2))
    await rt.account.signOut()
    if (!same) owner = randomUUID()
    await rt.account.signIn()
    await rt.account.setClientId(randomUUID())
    const current = rt.account.session()
    gate.resolve()
    await Promise.allSettled([registration, directory, push])
    expect(rt.account.session()).toEqual(current)
    expect(scope.current()).toBe(false)
    expect(
      calls.filter((c) => c.url.includes('/push') || c.url.includes('grant_type=refresh_token')),
    ).toHaveLength(0)
  },
)

const emptyVault = {
  getItem: async () => null,
  setItem: async () => {},
  deleteItem: async () => {},
}
