import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { encodeBase64url } from '@phosphor/shared/host-grant'
import { webCryptoIdentity } from '../data/host-transport'
import { createNativeIdentity, type RandomSource } from './identity-crypto'

const nodeRandom: RandomSource = {
  getRandomValues: (bytes) => {
    bytes.set(randomBytes(bytes.length))
    return bytes
  },
  randomUUID: () => randomUUID(),
}
const identity = createNativeIdentity(nodeRandom)

function signed(message: Uint8Array) {
  const keys = generateKeyPairSync('ed25519')
  const key = keys.publicKey.export({ format: 'jwk' }).x!
  const proof = encodeBase64url(sign(null, message, keys.privateKey))
  return { key, proof }
}

describe('createNativeIdentity', () => {
  it('verifies the same Ed25519 proofs as WebCrypto, and refuses the same tampering', async () => {
    const message = new TextEncoder().encode('phosphor-host-proof.v1 fixture')
    const { key, proof } = signed(message)
    expect(identity.verify(key, message, proof)).toBe(true)
    expect(await webCryptoIdentity.verify(key, message, proof)).toBe(true)

    const tampered = Uint8Array.from(message)
    tampered[0]! ^= 1
    expect(identity.verify(key, tampered, proof)).toBe(false)
    expect(await webCryptoIdentity.verify(key, tampered, proof)).toBe(false)
    expect(identity.verify(signed(message).key, message, proof)).toBe(false)
  })

  it('refuses malformed keys and signatures instead of throwing', () => {
    const message = new Uint8Array([1, 2, 3])
    const { key, proof } = signed(message)
    expect(identity.verify(key.slice(1), message, proof)).toBe(false)
    expect(identity.verify(key, message, proof.slice(2))).toBe(false)
    expect(identity.verify('!!', message, proof)).toBe(false)
    expect(identity.verify(encodeBase64url(new Uint8Array(32)), message, proof)).toBe(false)
  })

  it('refuses a non-canonical signature scalar (RFC 8032 strict, like OpenSSL)', () => {
    const message = new Uint8Array([7])
    const { key, proof } = signed(message)
    const bytes = Buffer.from(proof, 'base64url')
    // S + L (the group order) verifies under lenient rules but is not canonical.
    const L = 2n ** 252n + 27742317777372353535851937790883648493n
    let s = 0n
    for (let i = 63; i >= 32; i--) s = (s << 8n) | BigInt(bytes[i]!)
    s += L
    for (let i = 32; i < 64; i++) {
      bytes[i] = Number(s & 0xffn)
      s >>= 8n
    }
    expect(identity.verify(key, message, encodeBase64url(bytes))).toBe(false)
  })

  it('hashes with SHA-256 and draws randomness only from the platform source', async () => {
    const input = new TextEncoder().encode('fingerprint')
    expect(Buffer.from(await identity.sha256(input)).toString('hex')).toBe(
      createHash('sha256').update(input).digest('hex'),
    )
    expect(identity.randomHex(8)).toMatch(/^[0-9a-f]{16}$/)
    expect(identity.randomUUID()).toMatch(/^[0-9a-f-]{36}$/)
    const broken = createNativeIdentity({
      getRandomValues: () => new Uint8Array(0),
      randomUUID: () => 'not-a-uuid',
    })
    expect(() => broken.randomHex(8)).toThrow('random-unavailable')
    expect(() => broken.randomUUID()).toThrow('random-unavailable')
  })
})
