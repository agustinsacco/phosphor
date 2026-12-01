import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto'
import { afterEach, expect, it, vi } from 'vitest'
import { formatKeyFingerprint } from '@phosphor/shared/control-api'
import { createFakeHost, createLoopbackPair } from '@phosphor/shared/host-protocol-testing'
import type { IpcInvokeChannel } from '@phosphor/shared/ipc'
import { createBrowserApi } from './index'

const owner = '11111111-1111-4111-8111-111111111111'
const clientId = '22222222-2222-4222-8222-222222222222'
const hostId = '33333333-3333-4333-8333-333333333333'
const endpoint = 'https://characterization.tail.ts.net'
const stops: (() => void)[] = []
afterEach(() => stops.splice(0).forEach((stop) => stop()))

function fakeHost() {
  const keys = generateKeyPairSync('ed25519')
  const publicKey = keys.publicKey.export({ format: 'jwk' }).x!
  const now = new Date().toISOString()
  const machine = {
    id: hostId,
    endpoint,
    label: 'Characterization',
    hostname: 'fixture',
    platform: 'linux',
    arch: 'arm64',
    hostVersion: '1.0.0',
    enrolledAt: now,
    lastSeenAt: now,
    keyFingerprint: formatKeyFingerprint(
      createHash('sha256').update(Buffer.from(publicKey, 'base64url')).digest(),
    ),
    state: 'running',
    readiness: null,
    lanes: null,
  }
  const iss = 'https://control.invalid'
  const host = createFakeHost({
    expectations: { iss, hostId, owner, epoch: 1 },
    id: randomUUID,
    epoch: () => '0123456789abcdef',
    verifyGrant: () => ({
      v: 1,
      iss,
      kid: 'fixture',
      sub: owner,
      sid: owner,
      hostId,
      epoch: 1,
      client: { id: clientId, label: 'Fixture' },
      caps: ['sessions.read', 'sessions.control'],
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + 300,
      jti: '0123456789abcdef',
    }),
    verify: () => false,
    sign: (bytes) => sign(null, bytes, keys.privateKey),
  })
  return { host, publicKey, machine, now }
}

function fixture(grantEndpoint = endpoint) {
  const { host, publicKey, machine, now } = fakeHost()
  let signedIn = true
  const pending: (() => void)[] = []
  const fetch = vi.fn<typeof globalThis.fetch>(async (path) => {
    if (path === '/api/auth/session')
      return signedIn
        ? Response.json({
            user: { id: owner, login: 'fixture' },
            clientId,
            csrfToken: 'a'.repeat(43),
          })
        : new Response(null, { status: 401 })
    if (path === '/api/v1/machines') return Response.json({ machines: [machine], serverTime: now })
    if (path === '/api/v1/grants')
      return Response.json({
        grant: `phosphor-grant.v1.YQ.${'A'.repeat(86)}`,
        expiresAt: new Date(Date.now() + 300_000).toISOString(),
        host: { id: hostId, endpoint: grantEndpoint, publicKey },
      })
    throw new Error(`Unexpected fixture request: ${String(path)}`)
  })
  const delivery = { hold: false, pending }
  const socket = vi.fn(async () => {
    const { server, client } = createLoopbackPair()
    host.attach(server)
    return {
      ...client,
      onMessage: (listener: (text: string) => void) =>
        client.onMessage((text) => {
          if (delivery.hold && JSON.parse(text).type === 'result')
            pending.push(() => listener(text))
          else listener(text)
        }),
    }
  })
  let invalidate = () => {}
  const adapter = createBrowserApi({
    fetch,
    socket,
    storage: null,
    lifecycle: { subscribe: () => () => {} },
    invalidation: {
      publish() {},
      close() {},
      subscribe: (listener) => {
        invalidate = listener
        return () => {}
      },
    },
  })
  stops.push(adapter.dispose, host.stop)
  const ready = () =>
    vi.waitFor(async () =>
      expect((await adapter.api.invoke('hosts:snapshot'))[hostId]?.state).toBe('ready'),
    )
  return {
    ...adapter,
    host,
    fetch,
    socket,
    delivery,
    ready,
    loseOwner: () => {
      signedIn = false
      invalidate()
    },
  }
}

it('boots once through the cookie session and directory, then dials the grant-bound Host', async () => {
  const f = fixture()
  expect(await f.api.invoke('hosts:snapshot')).toEqual({})
  expect(f.fetch).not.toHaveBeenCalled()
  await Promise.all([f.start(), f.start()])
  await f.ready()
  expect(f.fetch.mock.calls.map(([path]) => path)).toEqual([
    '/api/auth/session',
    '/api/v1/machines',
    '/api/v1/grants',
  ])
  expect(f.socket).toHaveBeenCalledExactlyOnceWith('wss://characterization.tail.ts.net/v1/stream')
  expect(await f.api.invoke('account:get')).toMatchObject({ account: { status: 'signed-in' } })
})

it('denies known unsupported channels and refuses inherited names before effects', async () => {
  const f = fixture()
  await expect(f.api.invoke('account:cancelSignIn')).rejects.toThrow()
  for (const key of ['toString', '__proto__', 'hosts:not-a-channel'])
    await expect(f.api.invoke(key as IpcInvokeChannel, ...([] as never))).rejects.toThrow(
      'Unknown browser IPC channel.',
    )
  expect(f.fetch).not.toHaveBeenCalled()
  expect(f.socket).not.toHaveBeenCalled()
})

it('refuses a grant bound to another endpoint before dialing', async () => {
  const f = fixture('https://other.tail.ts.net')
  await f.start()
  await vi.waitFor(async () =>
    expect((await f.api.invoke('hosts:snapshot'))[hostId]?.lastError).toBe('grant-refused'),
  )
  expect(f.socket).not.toHaveBeenCalled()
})

it('receives a qualified Host attention notice and refuses a completion after tab invalidation', async () => {
  const f = fixture()
  await f.start()
  await f.ready()
  const lane = await f.api.invoke('hosts:createLane', hostId, { repositoryId: '0123456789abcdef' })
  const attention = vi.fn()
  const off = f.api.onHostAttention(attention)
  f.host.openDialog(lane.laneId!, randomUUID())
  await vi.waitFor(() =>
    expect(attention).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ hostId, laneId: lane.laneId, kind: 'needs-input' }),
    ),
  )
  off()
  f.delivery.hold = true
  const state = f.api.piCommand(lane.sessionId, { type: 'get_session_stats' })
  await vi.waitFor(() => expect(f.delivery.pending.length).toBeGreaterThan(0))
  f.loseOwner()
  for (const deliver of f.delivery.pending.splice(0)) deliver()
  expect(await state).toMatchObject({ success: false })
  expect(await state).not.toHaveProperty('data')
  expect(await f.api.invoke('hosts:snapshot')).toEqual({})
  expect(await f.api.invoke('pi:listLiveSessions')).toEqual([])
})
