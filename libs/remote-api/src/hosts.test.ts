import { expect, it, vi } from 'vitest'
import { browserCrypto, browserHash } from '@phosphor/host-client/crypto'
import {
  formatKeyFingerprint,
  type GrantIssueResponse,
  type MachineView,
} from '@phosphor/shared/control-api'
import { createBrowserHosts } from './hosts'

const now = Date.parse('2026-10-20T10:00:00Z')
const hostId = '11111111-1111-4111-8111-111111111111'
const endpoint = 'https://fixture.tail.ts.net'
const publicKey = 'A'.repeat(43)
const until = (ms: number) => new Date(now + ms).toISOString()

async function fixture(change: Partial<GrantIssueResponse>, checkGrant = vi.fn(async () => {})) {
  const fingerprint = await browserHash(new Uint8Array(32))
  const machine: MachineView = {
    id: hostId,
    label: 'Fixture',
    hostname: 'fixture',
    platform: 'linux',
    arch: 'arm64',
    hostVersion: '1.0.0',
    endpoint,
    enrolledAt: until(0),
    lastSeenAt: until(-600_000),
    state: 'running',
    readiness: null,
    lanes: null,
    keyFingerprint: formatKeyFingerprint(fingerprint),
  }
  const grant = {
    grant: 'synthetic',
    host: { id: hostId, endpoint, publicKey },
    expiresAt: until(300_000),
    ...change,
  }
  const control = {
    session: () => ({ clientId: 'fixture' }),
    generation: () => 1,
    machines: async () => ({ ok: true as const, machines: [machine], serverTime: until(0) }),
    grant: async () => grant,
  }
  const hosts = createBrowserHosts({
    control,
    checkGrant,
    socket: vi.fn(),
    identity: browserCrypto,
    hash: browserHash,
    now: () => now,
    changed() {},
    routinesChanged() {},
    attention() {},
  })
  await hosts.refresh()
  return { hosts, grant, machine, checkGrant }
}

it.each([
  ['wrong endpoint', { host: { id: hostId, endpoint: 'https://other.tail.ts.net', publicKey } }],
  ['wrong fingerprint', { host: { id: hostId, endpoint, publicKey: 'q'.repeat(43) } }],
  ['expired', { expiresAt: until(0) }],
  ['too long', { expiresAt: until(330_001) }],
] satisfies [string, Partial<GrantIssueResponse>][])(
  'refuses %s even with an accepting grant callback',
  async (_, change) => {
    const { hosts } = await fixture(change)
    try {
      await expect(hosts.grantFor(hostId)).rejects.toThrow('grant-refused')
    } finally {
      hosts.dispose()
    }
  },
)

it('lets the additional check refuse an otherwise valid target', async () => {
  const check = vi.fn(async () => {
    throw new Error('grant-refused')
  })
  const { hosts, grant, machine } = await fixture({}, check)
  try {
    await expect(hosts.grantFor(hostId)).rejects.toThrow('grant-refused')
    expect(check).toHaveBeenCalledExactlyOnceWith(grant, machine)
  } finally {
    hosts.dispose()
  }
})

it('drops a grant if the pool clears during the additional check', async () => {
  const gate = Promise.withResolvers<void>()
  const entered = Promise.withResolvers<void>()
  const check = vi.fn(() => {
    entered.resolve()
    return gate.promise
  })
  const { hosts } = await fixture({}, check)
  try {
    const grant = hosts.grantFor(hostId)
    const refused = expect(grant).rejects.toThrow('signed-out')
    await entered.promise
    hosts.clear()
    gate.resolve()
    await refused
    await expect(hosts.grantFor(hostId)).rejects.toThrow('grant-refused')
  } finally {
    hosts.dispose()
  }
})
