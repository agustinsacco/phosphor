import { randomUUID } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import {
  NATIVE_PUSH_ROUTES as P,
  nativePushRoute,
  parseNativePushNotifyResponse,
} from '@phosphor/shared/control-api'
import { createApp } from '../app'
import type { NativePushSender } from '../push/sender'
import { dependencies, signingKey, userId } from '../test-support'
import { fixture, mutationHeaders, origin } from '../web/test-fixture'

const APNS = 'ab'.repeat(32)
const FCM = 'fcm:' + 'F'.repeat(150)
const REF = 'RRRRRRRRRRRRRRRRRRRRRR'

function setup(sender?: Partial<NativePushSender>) {
  const deps = dependencies()
  const hostId = randomUUID(),
    clientId = randomUUID(),
    otherClient = randomUUID(),
    sid = randomUUID()
  const hostKey = signingKey()
  const send = vi.fn<NativePushSender['send']>(async (targets) => ({
    sent: targets.length,
    failed: 0,
    rejected: [],
  }))
  if (sender) deps.push = { configured: true, send, ...sender }
  const results: Record<string, unknown> = {
    control_account: { enabled: true, maxHosts: 20 },
    control_host_key: { outcome: 'active', publicKey: hostKey.publicKey },
    control_nonce_claim: { outcome: 'claimed' },
    control_native_push_register: { outcome: 'registered' },
    control_native_push_unregister: { outcome: 'removed' },
    control_native_push_forget: { outcome: 'forgotten' },
    control_native_push_targets: {
      outcome: 'targets',
      targets: [
        { clientId, platform: 'apns', token: APNS, environment: 'production' },
        { clientId: otherClient, platform: 'fcm', token: FCM },
      ],
    },
  }
  vi.mocked(deps.supabase.rpc).mockImplementation(async (name) => results[name])
  const app = createApp(deps)
  const token = `e30.${Buffer.from(JSON.stringify({ exp: deps.clock() / 1000 + 600, aud: 'authenticated', sub: userId, session_id: sid })).toString('base64url')}.c2ln`
  const user = (method: string, path: string, body?: unknown) =>
    app.request(path, {
      method,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
  const notify = (body: unknown) =>
    app.request(hostKey.request('POST', P.hostPush, body, deps.clock(), hostId))
  const rpcNames = () => vi.mocked(deps.supabase.rpc).mock.calls.map(([name]) => name)
  const logs = () => JSON.stringify(vi.mocked(deps.log).mock.calls)
  return { deps, hostId, clientId, otherClient, sid, results, user, notify, send, rpcNames, logs }
}

describe('PUT/DELETE /clients/:id/push', () => {
  it('registers this client for the caller and its Supabase session, never logging the token', async () => {
    const s = setup()
    const res = await s.user('PUT', nativePushRoute(s.clientId), {
      platform: 'apns',
      token: APNS,
      environment: 'development',
    })
    expect(res.status).toBe(204)
    expect(s.deps.supabase.rpc).toHaveBeenCalledWith('control_native_push_register', {
      p_user: userId,
      p_client: s.clientId,
      p_sid: s.sid,
      p_platform: 'apns',
      p_token: APNS,
      p_environment: 'development',
    })
    expect(s.deps.log).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'push.registered', clientId: s.clientId, platform: 'apns' }),
    )
    expect(s.logs()).not.toContain(APNS)
    await s.user('PUT', nativePushRoute(s.clientId), { platform: 'fcm', token: FCM })
    expect(s.deps.supabase.rpc).toHaveBeenLastCalledWith(
      'control_native_push_register',
      expect.objectContaining({ p_platform: 'fcm', p_token: FCM, p_environment: null }),
    )
    expect(s.logs()).not.toContain(FCM)
  })

  it('refuses a malformed id or registration before the database', async () => {
    const s = setup()
    for (const [path, body] of [
      ['/api/v1/clients/not-a-uuid/push', { platform: 'fcm', token: FCM }],
      [nativePushRoute(s.clientId), { platform: 'fcm', token: FCM, environment: 'production' }],
      [nativePushRoute(s.clientId), { platform: 'apns', token: APNS }],
      [nativePushRoute(s.clientId), { platform: 'web', token: FCM }],
    ] as const)
      expect((await s.user('PUT', path, body)).status).toBe(400)
    expect(s.rpcNames()).not.toContain('control_native_push_register')
    expect((await s.user('POST', nativePushRoute(s.clientId), {})).status).toBe(405)
  })

  it('maps the database outcomes: unknown client, account off, device cap', async () => {
    const s = setup()
    const put = () => s.user('PUT', nativePushRoute(s.clientId), { platform: 'fcm', token: FCM })
    for (const [answer, status] of [
      [{ outcome: 'not-found' }, 404],
      [{ outcome: 'account-disabled' }, 403],
      [{ outcome: 'device-limit' }, 409],
      [{ outcome: 'surprise' }, 503],
    ] as const) {
      s.results.control_native_push_register = answer
      expect((await put()).status).toBe(status)
    }
  })

  it('spends a per-account registration budget', async () => {
    const s = setup()
    const put = () => s.user('PUT', nativePushRoute(s.clientId), { platform: 'fcm', token: FCM })
    for (let i = 0; i < 10; i++) expect((await put()).status).toBe(204)
    expect((await put()).status).toBe(429)
    expect((await s.user('DELETE', nativePushRoute(s.clientId))).status).toBe(429)
  })

  it('unregisters with an empty body only', async () => {
    const s = setup()
    expect((await s.user('DELETE', nativePushRoute(s.clientId))).status).toBe(204)
    expect(s.deps.supabase.rpc).toHaveBeenCalledWith('control_native_push_unregister', {
      p_user: userId,
      p_client: s.clientId,
    })
    expect((await s.user('DELETE', nativePushRoute(s.clientId), { token: FCM })).status).toBe(400)
    s.results.control_native_push_unregister = { outcome: 'not-found' }
    expect((await s.user('DELETE', nativePushRoute(s.clientId))).status).toBe(404)
  })

  it('refuses a browser session: browsers use Web Push', async () => {
    const f = fixture(),
      l = await f.login()
    const res = await f.app.request(origin + nativePushRoute(randomUUID()), {
      method: 'PUT',
      headers: mutationHeaders(l.session, l.view.csrfToken),
      body: JSON.stringify({ platform: 'fcm', token: FCM }),
    })
    expect(res.status).toBe(403)
    expect(vi.mocked(f.deps.supabase.rpc).mock.calls.map(([name]) => name)).not.toContain(
      'control_native_push_register',
    )
  })
})

describe('POST /hosts/self/push', () => {
  it('answers unconfigured without reading devices when control has no credentials', async () => {
    const s = setup()
    const res = await s.notify({ v: 1, kind: 'finished', ref: REF })
    expect(await res.json()).toEqual({ outcome: 'unconfigured', sent: 0, failed: 0 })
    expect(s.rpcNames()).not.toContain('control_native_push_targets')
  })

  it('delivers one generic alert per live device, keyed by the reference, and never forwards lane data', async () => {
    const s = setup({})
    const res = await s.notify({ v: 1, kind: 'needs-input', ref: REF, laneId: randomUUID() })
    const answer = parseNativePushNotifyResponse(await res.json())
    expect(answer).toEqual({ ok: true, value: { outcome: 'sent', sent: 2, failed: 0 } })
    expect(s.deps.supabase.rpc).toHaveBeenCalledWith('control_native_push_targets', {
      p_host: s.hostId,
      p_ref: REF,
      p_ttl_sec: 600,
    })
    expect(s.send).toHaveBeenCalledWith(
      [
        {
          clientId: s.clientId,
          ref: REF,
          registration: { platform: 'apns', token: APNS, environment: 'production' },
        },
        { clientId: s.otherClient, ref: REF, registration: { platform: 'fcm', token: FCM } },
      ],
      'needs-input',
    )
    expect(s.logs()).not.toContain(APNS)
    expect(s.logs()).not.toContain(FCM)
    expect(s.deps.log).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'push.notify', hostId: s.hostId, result: 'sent' }),
    )
  })

  it('forgets exactly the tokens a provider rejected and reports failure honestly', async () => {
    const s = setup({
      send: vi.fn<NativePushSender['send']>(async (targets) => ({
        sent: 0,
        failed: 2,
        rejected: [targets[1]!],
      })),
    })
    const res = await s.notify({ v: 1, kind: 'failed', ref: REF })
    expect(await res.json()).toEqual({ outcome: 'failed', sent: 0, failed: 2 })
    expect(s.deps.supabase.rpc).toHaveBeenCalledWith('control_native_push_forget', {
      p_client: s.otherClient,
      p_token: FCM,
    })
  })

  it('sends nothing for a duplicate reference or an owner without devices', async () => {
    const s = setup({})
    s.results.control_native_push_targets = { outcome: 'duplicate' }
    expect(await (await s.notify({ v: 1, kind: 'finished', ref: REF })).json()).toEqual({
      outcome: 'duplicate',
      sent: 0,
      failed: 0,
    })
    s.results.control_native_push_targets = { outcome: 'targets', targets: [] }
    expect(await (await s.notify({ v: 1, kind: 'finished', ref: REF })).json()).toEqual({
      outcome: 'no-devices',
      sent: 0,
      failed: 0,
    })
    expect(s.send).not.toHaveBeenCalled()
  })

  it('refuses unsigned, malformed, gone and over-budget notifies', async () => {
    const s = setup({})
    const app = createApp(s.deps)
    expect(
      (
        await app.request(P.hostPush, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ v: 1, kind: 'finished', ref: REF }),
        })
      ).status,
    ).toBe(401)
    expect((await s.notify({ v: 1, kind: 'routine-finished', ref: REF })).status).toBe(400)
    s.results.control_native_push_targets = { outcome: 'gone' }
    expect((await s.notify({ v: 1, kind: 'finished', ref: REF })).status).toBe(410)
    s.results.control_native_push_targets = {
      outcome: 'targets',
      targets: [{ clientId: s.clientId, platform: 'apns', token: 'nope' }],
    }
    expect((await s.notify({ v: 1, kind: 'finished', ref: REF })).status).toBe(503)
    expect(s.send).not.toHaveBeenCalled()
  })

  it('spends a per-Host notify budget', async () => {
    const s = setup({})
    s.results.control_native_push_targets = { outcome: 'targets', targets: [] }
    for (let i = 0; i < 60; i++)
      expect((await s.notify({ v: 1, kind: 'finished', ref: REF })).status).toBe(200)
    expect((await s.notify({ v: 1, kind: 'finished', ref: REF })).status).toBe(429)
  })
})
