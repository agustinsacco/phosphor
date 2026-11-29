import { sign, type KeyObject } from 'node:crypto'

const segment = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')

/** A compact JWS: ES256 (P-256, raw r||s) for APNs, RS256 for Google's OAuth assertion. */
export function signJwt(
  alg: 'ES256' | 'RS256',
  key: KeyObject,
  header: Record<string, string>,
  claims: Record<string, string | number>,
): string {
  const input = `${segment({ alg, typ: 'JWT', ...header })}.${segment(claims)}`
  const signature =
    alg === 'ES256'
      ? sign('sha256', Buffer.from(input), { key, dsaEncoding: 'ieee-p1363' })
      : sign('sha256', Buffer.from(input), key)
  return `${input}.${signature.toString('base64url')}`
}
