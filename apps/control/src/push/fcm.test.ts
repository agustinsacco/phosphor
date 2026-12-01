import { generateKeyPairSync, verify } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { createFcmProvider } from './fcm'
import { createNativePushSender, type NativePushTarget } from './sender'

const TOKEN = 'fcm:' + 'F'.repeat(150)
const REF = 'RRRRRRRRRRRRRRRRRRRRRR'
const ENDPOINTS = { token: 'https://oauth.test/token', api: 'https://fcm.test' }
const target = (token = TOKEN): NativePushTarget => ({
  clientId: '00000000-0000-4000-8000-000000000021',
  ref: REF,
  registration: { platform: 'fcm', token },
})
const pair = generateKeyPairSync('rsa', { modulusLength: 2048 })
const config = {
  projectId: 'phosphor-mobile',
  clientEmail: 'push@phosphor-mobile.iam.gserviceaccount.com',
  key: pair.privateKey,
}

function setup(send: (body: unknown) => Response | Promise<Response>) {
  let clock = 1_800_000_000_000
  const calls: { url: string; init: RequestInit }[] = []
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    calls.push({ url: String(input), init: init! })
    if (String(input) === ENDPOINTS.token)
      return Response.json({ access_token: `access-${calls.length}`, expires_in: 3600 })
    return send(JSON.parse(String(init!.body)))
  })
  const log = vi.fn()
  const provider = createFcmProvider(config, {
    fetch,
    now: () => clock,
    log,
    endpoints: ENDPOINTS,
  })
  const sends = () => calls.filter((call) => call.url !== ENDPOINTS.token)
  const exchanges = () => calls.filter((call) => call.url === ENDPOINTS.token)
  return { provider, calls, sends, exchanges, log, advance: (ms: number) => (clock += ms) }
}
const error = (status: number, code: string) =>
  Response.json(
    { error: { status: 'X', details: [{ '@type': 'fcm.FcmError', errorCode: code }] } },
    { status },
  )

describe('createFcmProvider', () => {
  it('exchanges a signed service-account assertion once and sends a data-only generic alert', async () => {
    const s = setup(() => Response.json({ name: 'projects/x/messages/1' }))
    expect(await s.provider.send(target(), 'needs-input')).toBe('sent')
    expect(await s.provider.send(target(), 'finished')).toBe('sent')
    const [exchange] = s.exchanges()
    expect(s.exchanges()).toHaveLength(1)
    expect(exchange!.init.redirect).toBe('error')
    const form = new URLSearchParams(String(exchange!.init.body))
    expect(form.get('grant_type')).toBe('urn:ietf:params:oauth:grant-type:jwt-bearer')
    const [header, claims, signature] = form.get('assertion')!.split('.')
    expect(JSON.parse(Buffer.from(header!, 'base64url').toString())).toEqual({
      alg: 'RS256',
      typ: 'JWT',
    })
    expect(JSON.parse(Buffer.from(claims!, 'base64url').toString())).toEqual({
      iss: config.clientEmail,
      scope: 'https://www.googleapis.com/auth/firebase.messaging',
      aud: 'https://oauth2.googleapis.com/token',
      iat: 1_800_000_000,
      exp: 1_800_003_600,
    })
    expect(
      verify(
        'sha256',
        Buffer.from(`${header}.${claims}`),
        pair.publicKey,
        Buffer.from(signature!, 'base64url'),
      ),
    ).toBe(true)
    const [first, second] = s.sends()
    expect(first!.url).toBe('https://fcm.test/v1/projects/phosphor-mobile/messages:send')
    expect(new Headers(first!.init.headers).get('authorization')).toBe('Bearer access-1')
    expect(JSON.parse(String(first!.init.body))).toEqual({
      message: {
        token: TOKEN,
        data: {
          title: 'Phosphor',
          message: 'A lane needs your input.',
          body: JSON.stringify({ v: 1, kind: 'needs-input', ref: REF }),
        },
        android: { priority: 'high', ttl: '21600s' },
      },
    })
    expect(JSON.parse(String(second!.init.body)).message.android.priority).toBe('normal')
    expect(JSON.stringify(s.log.mock.calls)).not.toContain(TOKEN)
  })

  it('refreshes the access token before it expires and after a 401', async () => {
    const answers = [Response.json({}), new Response('{}', { status: 401 }), Response.json({})]
    const s = setup(() => answers.shift()!)
    await s.provider.send(target(), 'finished')
    s.advance(56 * 60_000)
    await s.provider.send(target(), 'finished')
    expect(s.exchanges()).toHaveLength(2)
    expect(await s.provider.send(target(), 'finished')).toBe('sent')
    expect(s.exchanges()).toHaveLength(3)
  })

  it('treats only UNREGISTERED as gone; a wrong project or bad payload never deletes tokens', async () => {
    const answers = [
      error(404, 'UNREGISTERED'),
      error(404, 'NOT_FOUND'),
      new Response('not json', { status: 404 }),
      error(400, 'INVALID_ARGUMENT'),
      error(429, 'QUOTA_EXCEEDED'),
      error(503, 'UNAVAILABLE'),
    ]
    const s = setup(() => answers.shift()!)
    const outcomes = []
    for (let i = 0; i < 6; i++) outcomes.push(await s.provider.send(target(), 'failed'))
    expect(outcomes).toEqual(['gone', 'failed', 'failed', 'failed', 'failed', 'failed'])
    expect(s.log).toHaveBeenCalledWith({ platform: 'fcm', status: 404, reason: 'UNREGISTERED' })
  })

  it('sends nothing when the token exchange fails, and survives a network error', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response('{}', { status: 400 }))
    const log = vi.fn()
    const provider = createFcmProvider(config, { fetch, now: Date.now, log, endpoints: ENDPOINTS })
    expect(await provider.send(target(), 'finished')).toBe('failed')
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(log).toHaveBeenCalledWith({ platform: 'fcm', status: 400, reason: 'oauth' })
    const s = setup(() => Promise.reject(new TypeError('network')))
    expect(await s.provider.send(target(), 'finished')).toBe('failed')
    expect(s.log).toHaveBeenLastCalledWith({ platform: 'fcm', status: 0, reason: 'unreachable' })
  })
})

describe('createNativePushSender', () => {
  it('is unconfigured with no credentials', async () => {
    const sender = createNativePushSender(
      { apns: null, fcm: null },
      { fetch: vi.fn(), now: Date.now, log: vi.fn() },
    )
    expect(sender.configured).toBe(false)
  })

  it('counts a platform without credentials as failed and reports the gone tokens', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
      if (String(input) === ENDPOINTS.token)
        return Response.json({ access_token: 'access', expires_in: 3600 })
      const token = JSON.parse(String(init!.body)).message.token as string
      return token.endsWith('G') ? error(404, 'UNREGISTERED') : Response.json({})
    })
    const sender = createNativePushSender(
      { apns: null, fcm: config },
      { fetch, now: Date.now, log: vi.fn(), fcmEndpoints: ENDPOINTS },
    )
    expect(sender.configured).toBe(true)
    const gone = target('fcm:' + 'G'.repeat(150))
    const apns: NativePushTarget = {
      clientId: '00000000-0000-4000-8000-000000000011',
      ref: REF,
      registration: { platform: 'apns', token: 'ab'.repeat(32), environment: 'production' },
    }
    expect(await sender.send([target(), gone, apns], 'finished')).toEqual({
      sent: 1,
      failed: 2,
      rejected: [gone],
    })
  })
})
