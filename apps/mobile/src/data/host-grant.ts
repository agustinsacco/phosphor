import { browserCrypto, type IdentityCrypto } from '@phosphor/host-client/crypto'
import {
  formatKeyFingerprint,
  parseGrantIssueResponse,
  type GrantIssueResponse,
  type MachineView,
} from '@phosphor/shared/control-api'
import { decodeBase64url, GRANT_LIMITS, splitGrant } from '@phosphor/shared/host-grant'

export type MobileMachine = Pick<MachineView, 'id' | 'endpoint' | 'keyFingerprint'>
export interface MobileSession {
  readonly ownerId: string
  readonly sessionId: string
  readonly clientId: string
}
export interface MobileIdentity extends IdentityCrypto {
  sha256(bytes: Uint8Array): Promise<Uint8Array>
}
/** Opt in only on runtimes with secure WebCrypto, including Ed25519. */
export const webCryptoIdentity: MobileIdentity = {
  ...browserCrypto,
  async sha256(bytes) {
    return new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', new Uint8Array(bytes)))
  },
}

/** Bind even renewal grants before they reach the socket. The Host verifies the signature. */
export async function boundGrant(
  response: GrantIssueResponse,
  machine: MobileMachine,
  session: MobileSession,
  identity: MobileIdentity,
  now: () => number,
): Promise<GrantIssueResponse> {
  const parsed = parseGrantIssueResponse(response)
  if (!parsed.ok) throw new Error('grant-refused')
  const grant = parsed.value
  const token = splitGrant(grant.grant)
  if (!token.ok) throw new Error('grant-refused')
  const claims = token.value.payload
  const key = decodeBase64url(grant.host.publicKey)
  if (
    grant.host.id !== machine.id ||
    grant.host.endpoint !== machine.endpoint ||
    claims.hostId !== machine.id ||
    claims.origin === 'machine' ||
    claims.sub !== session.ownerId ||
    claims.sid !== session.sessionId ||
    claims.client.id !== session.clientId ||
    !key ||
    formatKeyFingerprint(await identity.sha256(key)) !== machine.keyFingerprint
  )
    throw new Error('grant-refused')
  const expires = Date.parse(grant.expiresAt)
  const remaining = expires - now()
  // Same 30 s of clock tolerance as the web client's grant broker.
  if (
    expires !== claims.exp * 1000 ||
    remaining <= 0 ||
    remaining > (GRANT_LIMITS.ttlSec + 30) * 1000
  )
    throw new Error('grant-refused')
  return grant
}
