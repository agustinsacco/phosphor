import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { nodeRandom } from './__fixtures__/auth'
import { createAuthTransaction, parseAuthCallback } from './auth-callback'

describe('createAuthTransaction', () => {
  it('makes an RFC 7636 S256 pair and binds a fresh state into the redirect URL', () => {
    const tx = createAuthTransaction(nodeRandom)
    expect(tx.verifier).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(tx.challenge).toBe(createHash('sha256').update(tx.verifier).digest('base64url'))
    expect(tx.redirectUrl).toBe(`phosphor://auth/callback?state=${tx.state}`)
    expect(createAuthTransaction(nodeRandom).state).not.toBe(tx.state)
  })
})

describe('parseAuthCallback', () => {
  const tx = createAuthTransaction(nodeRandom)
  const base = `phosphor://auth/callback?state=${tx.state}`

  it('accepts only this transaction’s state with one well-formed code', () => {
    expect(parseAuthCallback(`${base}&code=0b1c2d3e-aaaa-4bbb-8ccc-123456789abc`, tx)).toEqual({
      kind: 'code',
      code: '0b1c2d3e-aaaa-4bbb-8ccc-123456789abc',
    })
    const other = createAuthTransaction(nodeRandom)
    expect(parseAuthCallback(`${base}&code=abc`, other)).toEqual({ kind: 'invalid' })
    expect(parseAuthCallback(`phosphor://auth/callback?code=abc`, tx)).toEqual({ kind: 'invalid' })
  })

  it('refuses other schemes, paths, duplicates and malformed codes', () => {
    for (const url of [
      `https://evil.invalid/auth/callback?state=${tx.state}&code=abc`,
      `phosphor://auth/callbackx?state=${tx.state}&code=abc`,
      `phosphor://other?state=${tx.state}&code=abc`,
      `${base}&code=abc&code=def`,
      `${base}&state=${tx.state}&code=abc`,
      `${base}&code=a%20b`,
      `${base}&code=%E0%A4%A`,
      `${base}`,
      `${base}&code=${'a'.repeat(5000)}`,
    ])
      expect(parseAuthCallback(url, tx)).toEqual({ kind: 'invalid' })
  })

  it('reports a denied sign-in from the query or the fragment, bounded and single-line', () => {
    expect(
      parseAuthCallback(`${base}&error=access_denied&error_description=User+said+no`, tx),
    ).toEqual({
      kind: 'denied',
      reason: 'User said no',
    })
    expect(parseAuthCallback(`${base}#error=server_error&error_code=bad%0Aline`, tx)).toEqual({
      kind: 'denied',
      reason: 'bad line',
    })
  })
})
