import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto'
import { afterEach, vi } from 'vitest'
import { formatKeyFingerprint, type GrantIssueResponse } from '@phosphor/shared/control-api'
import { encodeGrant, type GrantPayload } from '@phosphor/shared/host-grant'
import type { ClientFrame, FrameSocket, HostFrame } from '@phosphor/shared/host-protocol'
import { createFakeHost, createLoopbackPair } from '@phosphor/shared/host-protocol-testing'
import { type MobileHostPorts } from '../../src/data/host-transport'

export const disposals: (() => void)[] = []
afterEach(() => {
  for (const dispose of disposals.splice(0).reverse()) dispose()
})

export function lifecycle() {
  let active = true
  const listeners = new Set<() => void>()
  return {
    active: () => active,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    set(value: boolean) {
      active = value
      for (const listener of listeners) listener()
    },
  }
}

export function enrolled(
  capabilities: GrantPayload['caps'] = ['sessions.read', 'sessions.control'],
) {
  const keys = generateKeyPairSync('ed25519')
  const publicKey = keys.publicKey.export({ format: 'jwk' }).x!
  const machine = {
    id: randomUUID(),
    endpoint: 'https://fixture.tail.ts.net:47615',
    keyFingerprint: formatKeyFingerprint(
      createHash('sha256').update(Buffer.from(publicKey, 'base64url')).digest(),
    ),
  }
  const session = { clientId: randomUUID(), ownerId: randomUUID(), sessionId: randomUUID() }
  const expectations = {
    hostId: machine.id,
    iss: 'https://fixture.invalid',
    epoch: 1,
    owner: session.ownerId,
  }
  const host = createFakeHost({
    expectations,
    capabilities,
    id: randomUUID,
    epoch: () => '0123456789abcdef',
    verify: () => true,
    sign: (bytes) => sign(null, bytes, keys.privateKey),
  })
  disposals.push(host.stop)
  function grant(overrides?: Partial<GrantPayload>): GrantIssueResponse {
    const iat = Math.floor(Date.now() / 1000)
    const claims: GrantPayload = {
      v: 1,
      hostId: machine.id,
      iss: expectations.iss,
      epoch: 1,
      sub: session.ownerId,
      sid: session.sessionId,
      client: { id: session.clientId, label: 'Fixture' },
      kid: 'fixture',
      jti: '0123456789abcdef',
      caps: capabilities,
      iat,
      exp: iat + 300,
      ...overrides,
    }
    return {
      grant: encodeGrant(claims, () => new Uint8Array(64)),
      host: { id: machine.id, endpoint: machine.endpoint, publicKey },
      expiresAt: new Date(claims.exp * 1000).toISOString(),
    }
  }
  return { host, machine, session, grant }
}

export function link(t: ReturnType<typeof enrolled>) {
  const frames: ClientFrame[][] = []
  const pairs: ReturnType<typeof createLoopbackPair>[] = []
  const delivery: { drop: (frame: HostFrame) => boolean } = { drop: () => false }
  // Resource handlers not modeled by FakeHost. Tests must opt in per frame;
  // handshake, subscriptions, grants and receipts otherwise run on the shared fixture.
  const resource: { reply?: (f: ClientFrame) => HostFrame | undefined } = {}
  const socket = vi.fn(async (): Promise<FrameSocket> => {
    const pair = createLoopbackPair()
    pairs.push(pair)
    const sent: ClientFrame[] = []
    frames.push(sent)
    pair.server.onMessage((text) => sent.push(JSON.parse(text)))
    t.host.attach({
      ...pair.server,
      onMessage: (cb) =>
        pair.server.onMessage((text) => {
          const reply = resource.reply?.(JSON.parse(text))
          if (reply) pair.server.send(JSON.stringify(reply))
          else cb(text)
        }),
    })
    return {
      ...pair.client,
      onMessage: (cb) =>
        pair.client.onMessage((text) => {
          if (!delivery.drop(JSON.parse(text))) cb(text)
        }),
    }
  })
  const issueGrant = vi.fn<MobileHostPorts['issueGrant']>(async () => t.grant())
  return { frames, pairs, delivery, socket, issueGrant, resource }
}
