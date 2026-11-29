import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto'
import { formatKeyFingerprint, type GrantIssueResponse } from '@phosphor/shared/control-api'
import { encodeGrant, type GrantPayload } from '@phosphor/shared/host-grant'
import { createFakeHost, createLoopbackPair } from '@phosphor/shared/host-protocol-testing'
import type { NativeSocketEvent, PhosphorSocketModule } from '../native-socket'

/** A generated enrolled machine and in-memory Host; nothing here is a real key or account. */
export function enrolledHost(owner: { ownerId: string; sessionId: string }) {
  const keys = generateKeyPairSync('ed25519')
  const publicKey = keys.publicKey.export({ format: 'jwk' }).x!
  const machine = {
    id: randomUUID(),
    endpoint: 'https://fixture.tail.ts.net:47615',
    keyFingerprint: formatKeyFingerprint(
      createHash('sha256').update(Buffer.from(publicKey, 'base64url')).digest(),
    ),
  }
  const expectations = {
    hostId: machine.id,
    iss: 'https://fixture.invalid',
    epoch: 1,
    owner: owner.ownerId,
  }
  const host = createFakeHost({
    expectations,
    id: randomUUID,
    epoch: () => '0123456789abcdef',
    verify: () => true,
    sign: (bytes) => sign(null, bytes, keys.privateKey),
  })
  function grant(clientId: string, overrides?: Partial<GrantPayload>): GrantIssueResponse {
    const iat = Math.floor(Date.now() / 1000)
    const claims: GrantPayload = {
      v: 1,
      hostId: machine.id,
      iss: expectations.iss,
      epoch: 1,
      sub: owner.ownerId,
      sid: owner.sessionId,
      client: { id: clientId, label: 'Phosphor on iPhone' },
      kid: 'fixture',
      jti: '0123456789abcdef',
      caps: ['sessions.read', 'sessions.control'],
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
  return { host, machine, grant }
}

/**
 * The PhosphorSocket native module as JS sees it, backed by a loopback pair:
 * `connect` dials `attach` (the fake Host), and events cross like the bridge's.
 */
export function fakeSocketModule(
  attach?: (server: ReturnType<typeof createLoopbackPair>['server']) => void,
) {
  const listeners = new Map<string, ((event: NativeSocketEvent) => void)[]>()
  const emit = (name: string, event: NativeSocketEvent) =>
    queueMicrotask(() => {
      for (const listener of listeners.get(name) ?? []) listener(event)
    })
  const pairs = new Map<string, ReturnType<typeof createLoopbackPair>>()
  const connected: string[] = []
  const closed: { id: string; code: number; reason: string }[] = []
  const native: PhosphorSocketModule & {
    emit: typeof emit
    connected: string[]
    closed: typeof closed
  } = {
    emit,
    connected,
    closed,
    connect(id, url) {
      connected.push(url)
      if (!attach) return
      const pair = createLoopbackPair()
      pairs.set(id, pair)
      pair.client.onMessage((text) => emit('onMessage', { id, text }))
      pair.client.onClose((code) => emit('onClose', { id, code }))
      attach(pair.server)
      emit('onOpen', { id })
    },
    send: (id, text) => pairs.get(id)?.client.send(text),
    close(id, code, reason) {
      closed.push({ id, code, reason })
      const pair = pairs.get(id)
      if (pair) pair.client.close(code, reason)
      else emit('onClose', { id, code })
    },
    bufferedAmount: () => 0,
    addListener(name, listener) {
      listeners.set(name, [...(listeners.get(name) ?? []), listener])
      return {
        remove: () =>
          listeners.set(
            name,
            (listeners.get(name) ?? []).filter((l) => l !== listener),
          ),
      }
    },
  }
  return native
}
