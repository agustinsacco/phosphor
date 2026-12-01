import { ed25519 } from '@noble/curves/ed25519.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { decodeBase64url } from '@phosphor/shared/host-grant'
import { bytesToHex, type IdentityCrypto } from './crypto'

export interface NobleIdentity extends IdentityCrypto {
  sha256(bytes: Uint8Array): Promise<Uint8Array<ArrayBuffer>>
}

/**
 * Hermes has no WebCrypto. Randomness comes from the platform CSPRNG through
 * `expo-crypto` (SecRandomCopyBytes / SecureRandom), never Math.random.
 */
export interface RandomSource {
  getRandomValues(bytes: Uint8Array): Uint8Array
  randomUUID(): string
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

export function randomBytes(random: RandomSource, length: number): Uint8Array {
  const bytes = random.getRandomValues(new Uint8Array(length))
  if (bytes.length !== length) throw new Error('random-unavailable')
  return bytes
}

/**
 * SHA-256 and Ed25519 from the audited @noble libraries, matching what
 * `webCryptoIdentity` does with WebCrypto: the Host's proof is checked against
 * the enrolled key, and the grant's key against the enrolled fingerprint.
 */
export function createNativeIdentity(random: RandomSource): NobleIdentity {
  return {
    randomUUID() {
      const id = random.randomUUID().toLowerCase()
      if (!UUID.test(id)) throw new Error('random-unavailable')
      return id
    },
    randomHex: (length) => bytesToHex(randomBytes(random, length)),
    verify(key, message, proof) {
      const publicKey = decodeBase64url(key)
      const signature = decodeBase64url(proof)
      if (publicKey?.length !== 32 || signature?.length !== 64) return false
      try {
        // RFC 8032 strict verification (no ZIP-215 leniency), like WebCrypto and OpenSSL.
        return ed25519.verify(signature, message, publicKey, { zip215: false })
      } catch {
        return false
      }
    },
    async sha256(bytes) {
      return sha256(bytes)
    },
  }
}
