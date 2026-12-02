import { encodeBase64url } from '@phosphor/shared/host-grant'
import { ed25519 } from '@noble/curves/ed25519.js'
import { createNativeIdentity } from '@phosphor/host-client/noble-identity'
import { formatKeyFingerprint, type MachineView } from '@phosphor/shared/control-api'
// Import the runtime-only fixture pieces: the barrel also exports the Vitest conformance runner.
import { createFakeHost } from '@phosphor/shared/host-protocol-testing/fake-host'
import { createLoopbackPair } from '@phosphor/shared/host-protocol-testing/loopback'
import { createRemoteApi, type RemoteControl } from '../index'

const OWNER = '11111111-1111-4111-8111-111111111111'
const CLIENT = '22222222-2222-4222-8222-222222222222'
const HOST = '33333333-3333-4333-8333-333333333333'
const ISSUER = 'https://control.invalid'
const ENDPOINT = 'https://remote-api-fixture.tail.ts.net'
const SECRET = new Uint8Array(32).fill(9)

const unsupported = () => {
  throw new Error('Unused by this smoke fixture.')
}

/**
 * The neutral adapter over the in-memory fake Host. Dials wait for `dials.hold` while it is set,
 * so a test can look at the pool between a directory read and the new connection's handshake.
 */
export async function fixtureAdapter() {
  let next = 0
  const identity = createNativeIdentity({
    getRandomValues: (bytes) => bytes.fill(++next),
    randomUUID: () => `00000000-0000-4000-8000-${String(++next).padStart(12, '0')}`,
  })
  const { host, machine, publicKey, now, serverTime } = await makeHost(identity)
  const dials: { hold?: Promise<void>; count: number } = { count: 0 }
  const adapter = createRemoteApi({
    platform: 'linux',
    control(events): RemoteControl {
      let owner: string | undefined
      return {
        view: () => ({ account: { status: 'signed-out' } }),
        session: () => ({ clientId: CLIENT }),
        generation: () => 1,
        // The first read adopts the owner; later reads keep it, as the native account does.
        refresh: async () => {
          if (owner) return
          owner = OWNER
          events.invalidate(OWNER)
        },
        signIn: unsupported,
        signOut: unsupported,
        invalidate: unsupported,
        dispose: () => {},
        machines: async () => ({ ok: true, machines: [machine], serverTime }),
        lookup: unsupported,
        approve: unsupported,
        rename: unsupported,
        setMachineReach: unsupported,
        remove: unsupported,
        configure: unsupported,
        grant: async () => ({
          grant: `phosphor-grant.v1.YQ.${'A'.repeat(86)}`,
          expiresAt: new Date(now + 300_000).toISOString(),
          host: { id: HOST, endpoint: ENDPOINT, publicKey },
        }),
      }
    },
    socket: async (url) => {
      if (url !== 'wss://remote-api-fixture.tail.ts.net/v1/stream') throw Error('Wrong endpoint')
      dials.count++
      await dials.hold
      const pair = createLoopbackPair()
      host.attach(pair.server)
      return pair.client
    },
    hash: identity.sha256,
    identity,
    notifications: { notify: async () => false, attention: async () => {} },
    effects: { save: unsupported, openExternal: unsupported },
  })
  return { adapter, host, dials, hostId: HOST }
}

/** No WebCrypto subtle or DOM. The transport, auth metadata and UUIDs are synthetic. */
export async function compositionSmoke() {
  const { adapter, host } = await fixtureAdapter()
  try {
    await adapter.refresh()
    const state = await ready(adapter)
    const lane = await adapter.api.invoke('hosts:createLane', HOST, {
      repositoryId: '0123456789abcdef',
    })
    return { state, target: lane.target }
  } finally {
    adapter.dispose()
    host.stop()
  }
}

async function makeHost(identity: ReturnType<typeof createNativeIdentity>) {
  const key = ed25519.getPublicKey(SECRET)
  const publicKey = encodeBase64url(key)
  const now = Date.now()
  const serverTime = new Date(now).toISOString()
  const machine: MachineView = {
    id: HOST,
    endpoint: ENDPOINT,
    label: 'Fixture Host',
    hostname: 'fixture',
    platform: 'linux',
    arch: 'arm64',
    hostVersion: '1.0.0',
    keyFingerprint: formatKeyFingerprint(await identity.sha256(key)),
    enrolledAt: serverTime,
    lastSeenAt: serverTime,
    state: 'running',
    readiness: null,
    lanes: null,
  }
  const host = createFakeHost({
    expectations: { iss: ISSUER, hostId: HOST, owner: OWNER, epoch: 1 },
    id: identity.randomUUID,
    epoch: () => '0123456789abcdef',
    sign: (bytes) => ed25519.sign(bytes, SECRET),
    verify: () => false,
    verifyGrant: () => ({
      v: 1,
      iss: ISSUER,
      kid: 'fixture',
      sub: OWNER,
      sid: OWNER,
      hostId: HOST,
      epoch: 1,
      client: { id: CLIENT, label: 'Fixture' },
      caps: ['sessions.read', 'sessions.control'],
      iat: Math.floor(now / 1000),
      exp: Math.floor(now / 1000) + 300,
      jti: '0123456789abcdef',
    }),
  })
  return { host, machine, publicKey, now, serverTime }
}

/** Resolves once the fixture Host's connection is ready. */
export async function ready(adapter: ReturnType<typeof createRemoteApi>) {
  const deadline = Date.now() + 2000
  while (Date.now() < deadline) {
    const snapshot = (await adapter.api.invoke('hosts:snapshot'))[HOST]
    if (snapshot?.state === 'ready') return snapshot.state
    await new Promise<void>((resolve) => setTimeout(resolve, 10))
  }
  throw Error('Fake Host did not reach ready')
}
