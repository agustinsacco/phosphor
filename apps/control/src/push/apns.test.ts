import { generateKeyPairSync, verify, type KeyObject } from 'node:crypto'
import { once } from 'node:events'
import { createServer, type IncomingHttpHeaders, type Http2Server } from 'node:http2'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApnsProvider } from './apns'
import type { NativePushTarget } from './sender'

const TOKEN = 'ab'.repeat(32)
const REF = 'RRRRRRRRRRRRRRRRRRRRRR'
const target = (environment: 'production' | 'development' = 'production'): NativePushTarget => ({
  clientId: '00000000-0000-4000-8000-000000000011',
  ref: REF,
  registration: { platform: 'apns', token: TOKEN, environment },
})

interface Seen {
  headers: IncomingHttpHeaders
  body: string
}
const servers: Http2Server[] = []
afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.close()
  }
})

/** A cleartext HTTP/2 stand-in for one APNs gateway, answering from `reply`. */
async function gateway(reply: (seen: Seen) => { status: number; body?: unknown }) {
  const seen: Seen[] = []
  const server = createServer((request, response) => {
    let body = ''
    request.setEncoding('utf8')
    request.on('data', (chunk: string) => (body += chunk))
    request.on('end', () => {
      const entry = { headers: request.headers, body }
      seen.push(entry)
      const answer = reply(entry)
      response.writeHead(answer.status, { 'apns-id': 'id' })
      response.end(answer.body === undefined ? '' : JSON.stringify(answer.body))
    })
  })
  servers.push(server)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return { seen, origin }
}

function setup(
  origins: { production: string; development: string },
  now = () => 1_800_000_000_000,
) {
  const pair = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  const log = vi.fn()
  const provider = createApnsProvider(
    {
      key: pair.privateKey,
      keyId: 'ABC123DEFG',
      teamId: 'TEAM123456',
      topic: 'works.phosphor.mobile',
    },
    { now, log, origins },
  )
  return { provider, log, publicKey: pair.publicKey }
}

function checkJwt(authorization: string | undefined, publicKey: KeyObject) {
  const [scheme, jwt] = (authorization ?? '').split(' ')
  expect(scheme).toBe('bearer')
  const [header, claims, signature] = jwt!.split('.')
  expect(JSON.parse(Buffer.from(header!, 'base64url').toString())).toEqual({
    alg: 'ES256',
    typ: 'JWT',
    kid: 'ABC123DEFG',
  })
  expect(JSON.parse(Buffer.from(claims!, 'base64url').toString())).toEqual({
    iss: 'TEAM123456',
    iat: 1_800_000_000,
  })
  expect(
    verify(
      'sha256',
      Buffer.from(`${header}.${claims}`),
      { key: publicKey, dsaEncoding: 'ieee-p1363' },
      Buffer.from(signature!, 'base64url'),
    ),
  ).toBe(true)
  return jwt
}

describe('createApnsProvider', () => {
  it('posts a generic alert to the token on its own gateway with a signed provider token', async () => {
    const production = await gateway(() => ({ status: 200 }))
    const development = await gateway(() => ({ status: 200 }))
    const s = setup({ production: production.origin, development: development.origin })
    expect(await s.provider.send(target('development'), 'needs-input')).toBe('sent')
    expect(production.seen).toHaveLength(0)
    const [request] = development.seen
    expect(request!.headers[':path']).toBe(`/3/device/${TOKEN}`)
    expect(request!.headers[':method']).toBe('POST')
    expect(request!.headers).toMatchObject({
      'apns-topic': 'works.phosphor.mobile',
      'apns-push-type': 'alert',
      'apns-priority': '10',
      'apns-expiration': String(1_800_000_000 + 6 * 3600),
    })
    expect(request!.headers['apns-collapse-id']).toBeUndefined()
    const jwt = checkJwt(request!.headers.authorization, s.publicKey)
    expect(JSON.parse(request!.body)).toEqual({
      aps: {
        alert: { title: 'Phosphor', body: 'A lane needs your input.' },
        sound: 'default',
        'thread-id': 'phosphor',
      },
      body: { v: 1, kind: 'needs-input', ref: REF },
    })
    expect(await s.provider.send(target('development'), 'finished')).toBe('sent')
    expect(development.seen[1]!.headers['apns-priority']).toBe('5')
    expect(development.seen[1]!.headers.authorization).toBe(`bearer ${jwt}`)
    expect(JSON.stringify(s.log.mock.calls)).not.toContain(TOKEN)
    expect(s.log).toHaveBeenCalledWith({ platform: 'apns', status: 200, reason: 'ok' })
    s.provider.close()
  })

  it('treats only a dead token as gone, never a topic mismatch', async () => {
    const answers = [
      { status: 410, body: { reason: 'Unregistered' } },
      { status: 400, body: { reason: 'BadDeviceToken' } },
      { status: 400, body: { reason: 'DeviceTokenNotForTopic' } },
      { status: 429, body: { reason: 'TooManyRequests' } },
      { status: 500, body: { reason: 'InternalServerError' } },
    ]
    const g = await gateway(() => answers.shift()!)
    const s = setup({ production: g.origin, development: g.origin })
    const outcomes = []
    for (let i = 0; i < 5; i++) outcomes.push(await s.provider.send(target(), 'failed'))
    expect(outcomes).toEqual(['gone', 'gone', 'failed', 'failed', 'failed'])
    expect(s.log).toHaveBeenCalledWith({
      platform: 'apns',
      status: 400,
      reason: 'DeviceTokenNotForTopic',
    })
    s.provider.close()
  })

  it('signs a fresh provider token after Apple calls it expired', async () => {
    const answers = [{ status: 403, body: { reason: 'ExpiredProviderToken' } }, { status: 200 }]
    const g = await gateway(() => answers.shift()!)
    const s = setup({ production: g.origin, development: g.origin })
    expect(await s.provider.send(target(), 'finished')).toBe('failed')
    expect(await s.provider.send(target(), 'finished')).toBe('sent')
    expect(g.seen[0]!.headers.authorization).not.toBe(g.seen[1]!.headers.authorization)
    s.provider.close()
  })

  it('reports an unreachable gateway as a failure, without throwing', async () => {
    const g = await gateway(() => ({ status: 200 }))
    servers.pop()!.close()
    await new Promise((done) => setTimeout(done, 20))
    const s = setup({ production: g.origin, development: g.origin })
    expect(await s.provider.send(target(), 'finished')).toBe('failed')
    expect(s.log).toHaveBeenCalledWith({ platform: 'apns', status: 0, reason: 'unreachable' })
    s.provider.close()
  })
})
