import { ed25519 } from '@noble/curves/ed25519.js'
import { createNativeIdentity } from '@phosphor/host-client/noble-identity'
import { createRemoteApi, type RemoteControl } from '@phosphor/remote-api'
import { formatKeyFingerprint, type MachineView } from '@phosphor/shared/control-api'
import { GRANT_LIMITS, encodeBase64url } from '@phosphor/shared/host-grant'
import { createFakeHost } from '@phosphor/shared/host-protocol-testing/fake-host'
import { createLoopbackPair } from '@phosphor/shared/host-protocol-testing/loopback'

export const OWNER = '11111111-1111-4111-8111-111111111111'
export const CLIENT = '22222222-2222-4222-8222-222222222222'
export const HOST = '33333333-3333-4333-8333-333333333333'
export const REPOSITORY = '0123456789abcdef'
const ISSUER = 'https://control.invalid'
const ENDPOINT = 'https://realm-fixture.tail.ts.net'
const SECRET = new Uint8Array(32).fill(9)
const CAPS = ['sessions.read', 'sessions.control', 'workspaces.read'] as const

const unsupported = () => {
  throw new Error('Not in the realm fixture.')
}

/**
 * The trusted side the broker would hold, in the test page: the real remote adapter over the
 * shared in-memory fake Host, with a signed-in synthetic account. No network, no credential.
 */
export async function createFixtureRemote() {
  const identity = createNativeIdentity({
    getRandomValues: (bytes) => {
      crypto.getRandomValues(bytes as Uint8Array<ArrayBuffer>)
      return bytes
    },
    randomUUID: () => crypto.randomUUID(),
  })
  const publicKey = ed25519.getPublicKey(SECRET)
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
    keyFingerprint: formatKeyFingerprint(await identity.sha256(publicKey)),
    enrolledAt: serverTime,
    lastSeenAt: serverTime,
    state: 'running',
    readiness: null,
    lanes: null,
  }
  // Each directory read and dial waits this long: a phone's Control and tailnet round trips.
  let latency = 0
  const network = () => new Promise((resolve) => setTimeout(resolve, latency))
  const host = createFakeHost({
    expectations: { iss: ISSUER, hostId: HOST, owner: OWNER, epoch: 1 },
    id: identity.randomUUID,
    epoch: () => '0123456789abcdef',
    sign: (bytes) => ed25519.sign(bytes, SECRET),
    verify: () => false,
    capabilities: CAPS,
    repositories: [{ id: REPOSITORY, name: 'realm-fixture', path: '/fixture/realm' }],
    verifyGrant: () => ({
      v: 1,
      iss: ISSUER,
      kid: 'fixture',
      sub: OWNER,
      sid: OWNER,
      hostId: HOST,
      epoch: 1,
      client: { id: CLIENT, label: 'Phosphor realm fixture' },
      caps: [...CAPS],
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + GRANT_LIMITS.ttlSec,
      jti: crypto.randomUUID().replaceAll('-', '').slice(0, 16),
    }),
  })
  const remote = createRemoteApi({
    platform: 'linux',
    control: (events) => fixtureControl(events, machine, encodeBase64url(publicKey), network),
    socket: async (url) => {
      if (url !== `${ENDPOINT.replace('https', 'wss')}/v1/stream`) throw Error('Wrong endpoint')
      await network()
      const pair = createLoopbackPair()
      host.attach(pair.server)
      return pair.client
    },
    hash: identity.sha256,
    identity,
    notifications: { notify: async () => false, attention: async () => {} },
    effects: { save: unsupported, openExternal: unsupported },
  })
  await remote.refresh()
  return { remote, host, latency: (ms: number) => (latency = ms) }
}

function fixtureControl(
  events: Parameters<Parameters<typeof createRemoteApi>[0]['control']>[0],
  machine: MachineView,
  publicKey: string,
  network: () => Promise<unknown>,
): RemoteControl {
  let owner: string | undefined
  const view = {
    account: {
      status: 'signed-in' as const,
      user: { login: 'realm-fixture', name: 'Realm Fixture', email: null },
      remembered: true,
    },
  }
  return {
    view: () => view,
    session: () => ({ clientId: CLIENT }),
    generation: () => 1,
    // The first read adopts the owner; later reads keep it, as the native account does.
    refresh: async () => {
      if (owner) return
      owner = OWNER
      events.invalidate(OWNER)
    },
    signIn: () => view,
    signOut: unsupported,
    invalidate: unsupported,
    dispose: () => {},
    machines: async () => {
      await network()
      const serverTime = new Date().toISOString()
      return { ok: true, machines: [{ ...machine, lastSeenAt: serverTime }], serverTime }
    },
    lookup: unsupported,
    approve: unsupported,
    rename: unsupported,
    setMachineReach: unsupported,
    remove: unsupported,
    configure: unsupported,
    grant: async () => ({
      grant: `phosphor-grant.v1.YQ.${'A'.repeat(86)}`,
      expiresAt: new Date(Date.now() + GRANT_LIMITS.ttlSec * 1000).toISOString(),
      host: { id: machine.id, endpoint: machine.endpoint, publicKey },
    }),
  }
}
