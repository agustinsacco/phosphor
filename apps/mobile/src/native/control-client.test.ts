import { randomUUID } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { CONTROL, fakeFetch } from './__fixtures__/auth'
import type { AccessToken } from './account'
import { ensureClient } from './client-registration'
import { createControlClient, nativePushRoute, type ControlAuth } from './control-client'

function auth(tokens: AccessToken[] = [{ ok: true, token: 't1' }]) {
  const queue = [...tokens]
  return {
    accessToken: vi.fn(async () => queue[0]!),
    unauthorized: vi.fn(async (): Promise<AccessToken> => ({ ok: true, token: 't2' })),
    expire: vi.fn(async () => undefined),
  } satisfies ControlAuth
}
const me = { account: { login: 'octo-fixture' }, enabled: true, maxHosts: 3 }
const header = (init: RequestInit, name: string) => (init.headers as Record<string, string>)[name]

describe('createControlClient', () => {
  it('sends the bearer token, no cookies and a trace, and parses through the shared contract', async () => {
    const { impl, calls } = fakeFetch({
      [`GET ${CONTROL}/api/v1/me`]: () => ({ status: 200, body: me }),
    })
    const client = createControlClient({
      controlUrl: CONTROL,
      fetch: impl,
      auth: auth(),
      trace: () => '0123456789abcdef',
    })
    const result = await client.me()
    expect(result).toEqual({ ok: true, value: { account: me.account, enabled: true, maxHosts: 3 } })
    expect(header(calls[0]!.init, 'authorization')).toBe('Bearer t1')
    expect(header(calls[0]!.init, 'x-phosphor-trace')).toBe('0123456789abcdef')
    expect(header(calls[0]!.init, 'x-phosphor-client')).toBeUndefined()
    expect(calls[0]!.init.credentials).toBe('omit')
  })

  it('retries a 401 once with a refreshed token, and ends the session on a second 401', async () => {
    let n = 0
    const { impl, calls } = fakeFetch({
      [`GET ${CONTROL}/api/v1/me`]: () => (n++ === 0 ? { status: 401 } : { status: 200, body: me }),
    })
    const a = auth()
    const client = createControlClient({
      controlUrl: CONTROL,
      fetch: impl,
      auth: a,
      trace: () => '0'.repeat(16),
    })
    expect((await client.me()).ok).toBe(true)
    expect(header(calls[1]!.init, 'authorization')).toBe('Bearer t2')

    const always = fakeFetch({ [`GET ${CONTROL}/api/v1/me`]: () => ({ status: 401 }) })
    const b = auth()
    const refused = createControlClient({
      controlUrl: CONTROL,
      fetch: always.impl,
      auth: b,
      trace: () => '0'.repeat(16),
    })
    expect(await refused.me()).toEqual({ ok: false, code: 'signed-out' })
    expect(b.expire).toHaveBeenCalledTimes(1)
  })

  it('maps errors, offline and malformed answers without passing peer text through', async () => {
    const { impl } = fakeFetch({
      [`GET ${CONTROL}/api/v1/machines`]: () => ({
        status: 403,
        body: { error: { code: 'forbidden', message: 'suspended <script>' } },
      }),
      [`GET ${CONTROL}/api/v1/me`]: () => ({ status: 200, body: { account: 'junk' } }),
    })
    const client = createControlClient({
      controlUrl: CONTROL,
      fetch: impl,
      auth: auth(),
      trace: () => '0'.repeat(16),
    })
    expect(await client.machines()).toEqual({ ok: false, code: 'forbidden' })
    expect(await client.me()).toEqual({ ok: false, code: 'internal' })
    expect(await client.clients()).toEqual({ ok: false, code: 'offline' })
    const signedOut = createControlClient({
      controlUrl: CONTROL,
      fetch: impl,
      auth: auth([{ ok: false, reason: 'signed-out' }]),
      trace: () => '0'.repeat(16),
    })
    expect(await signedOut.me()).toEqual({ ok: false, code: 'signed-out' })
  })

  it('issues grants and revokes clients only with valid ids, and requires an empty 204', async () => {
    const id = randomUUID()
    const { impl, calls } = fakeFetch({
      [`DELETE ${CONTROL}/api/v1/clients/${id}`]: () => ({ status: 204 }),
      [`PUT ${CONTROL}${nativePushRoute(id)}`]: () => ({ status: 200, body: {} }),
    })
    const client = createControlClient({
      controlUrl: CONTROL,
      fetch: impl,
      auth: auth(),
      trace: () => '0'.repeat(16),
    })
    expect(await client.revokeClient(id)).toEqual({ ok: true, value: null })
    expect(await client.revokeClient('../me')).toEqual({ ok: false, code: 'bad-request' })
    expect(await client.issueGrant({ hostId: 'x', clientId: id })).toEqual({
      ok: false,
      code: 'bad-request',
    })
    expect(await client.registerPush(id, { platform: 'fcm', token: 'f'.repeat(40) })).toEqual({
      ok: false,
      code: 'internal',
    })
    expect(calls.map((call) => call.init.method)).toEqual(['DELETE', 'PUT'])
  })

  it('registers and clears the push token with the shared contract, refusing a bad token locally', async () => {
    const id = randomUUID()
    const { impl, calls } = fakeFetch({
      [`PUT ${CONTROL}${nativePushRoute(id)}`]: () => ({ status: 204 }),
      [`DELETE ${CONTROL}${nativePushRoute(id)}`]: () => ({ status: 204 }),
    })
    const client = createControlClient({
      controlUrl: CONTROL,
      fetch: impl,
      auth: auth(),
      trace: () => '0'.repeat(16),
    })
    const token = { platform: 'apns', token: 'ab'.repeat(32), environment: 'development' } as const
    expect(await client.registerPush(id, token)).toEqual({ ok: true, value: null })
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual(token)
    expect(await client.unregisterPush(id)).toEqual({ ok: true, value: null })
    expect(
      await client.registerPush(id, {
        platform: 'fcm',
        token: 'f'.repeat(40),
        environment: 'production',
      } as never),
    ).toEqual({ ok: false, code: 'bad-request' })
    expect(calls.map((call) => call.init.method)).toEqual(['PUT', 'DELETE'])
  })
})

describe('ensureClient', () => {
  const label = 'Phosphor on iPhone'
  function control(clients: { id: string; revokedAt: string | null }[] | 'offline') {
    return {
      clients: vi.fn(async () =>
        clients === 'offline'
          ? ({ ok: false, code: 'offline' } as const)
          : ({
              ok: true,
              value: { clients: clients.map((c) => ({ ...c, label, kind: 'desktop' as const })) },
            } as const),
      ),
      registerClient: vi.fn(async (l: string) => ({
        ok: true as const,
        value: { client: { id: randomUUID(), label: l } },
      })),
    }
  }

  it('keeps an active stored client, and keeps it offline', async () => {
    const id = randomUUID()
    const save = vi.fn(async () => undefined)
    const active = control([{ id, revokedAt: null }])
    expect(await ensureClient({ control: active, current: () => id, save, label })).toEqual({
      ok: true,
      clientId: id,
    })
    expect(
      await ensureClient({ control: control('offline'), current: () => id, save, label }),
    ).toEqual({ ok: true, clientId: id })
    expect(active.registerClient).not.toHaveBeenCalled()
    expect(save).not.toHaveBeenCalled()
  })

  it('registers when none is stored, or the stored one is revoked or gone', async () => {
    for (const listed of [[], [{ id: 'stored', revokedAt: '2026-11-01T00:00:00.000Z' }]]) {
      const save = vi.fn(async () => undefined)
      const c = control(listed)
      const result = await ensureClient({ control: c, current: () => 'stored', save, label })
      expect(result.ok).toBe(true)
      expect(c.registerClient).toHaveBeenCalledWith(label)
      expect(save).toHaveBeenLastCalledWith(result.ok ? result.clientId : null)
    }
    const fresh = control([])
    await ensureClient({ control: fresh, current: () => null, save: async () => undefined, label })
    expect(fresh.clients).not.toHaveBeenCalled()
  })
})
