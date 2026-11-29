import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { TARGET, accessToken, fakeFetch, sessionBody } from './__fixtures__/auth'
import { AuthRefused, AuthUnavailable, accessTokenClaims, createGoTrue } from './gotrue'

const ids = () => ({ userId: randomUUID(), sessionId: randomUUID() })

describe('createGoTrue', () => {
  it('builds the GitHub PKCE authorize URL with the bound redirect', () => {
    const url = createGoTrue(TARGET, fakeFetch({}).impl).authorizeUrl(
      'phosphor://auth/callback?state=abc',
      'challenge_value',
    )
    expect(url).toBe(
      'https://auth.fixture.invalid/auth/v1/authorize?provider=github' +
        '&redirect_to=phosphor%3A%2F%2Fauth%2Fcallback%3Fstate%3Dabc' +
        '&code_challenge=challenge_value&code_challenge_method=s256',
    )
  })

  it('exchanges a code, keeps only named fields and reads the session id', async () => {
    const { userId, sessionId } = ids()
    const { impl, calls } = fakeFetch({
      [`POST ${TARGET.url}/auth/v1/token?grant_type=pkce`]: () => ({
        status: 200,
        body: sessionBody({ userId, sessionId, refresh: 'r1', expiresIn: 60 }),
      }),
    })
    const session = await createGoTrue(TARGET, impl, () => 1_000).exchange('code1', 'verifier1')
    expect(session).toEqual({
      accessToken: accessToken(userId, sessionId),
      refreshToken: 'r1',
      expiresAt: 61_000,
      sessionId,
      user: { id: userId, login: 'octo-fixture', name: 'Fixture Person' },
    })
    expect(JSON.stringify(session)).not.toContain('must-be-dropped')
    const init = calls[0]!.init
    expect(JSON.parse(String(init.body))).toEqual({
      auth_code: 'code1',
      code_verifier: 'verifier1',
    })
    expect(init.credentials).toBe('omit')
    expect((init.headers as Record<string, string>).apikey).toBe(TARGET.key)
  })

  it('separates refusal from unavailability', async () => {
    const answer = { status: 400, body: { error_code: 'refresh_token_already_used' } }
    const refuse = fakeFetch({
      [`POST ${TARGET.url}/auth/v1/token?grant_type=refresh_token`]: () => answer,
    })
    await expect(createGoTrue(TARGET, refuse.impl).refresh('r')).rejects.toBeInstanceOf(AuthRefused)
    for (const status of [429, 503]) {
      const busy = fakeFetch({
        [`POST ${TARGET.url}/auth/v1/token?grant_type=refresh_token`]: () => ({ status }),
      })
      await expect(createGoTrue(TARGET, busy.impl).refresh('r')).rejects.toBeInstanceOf(
        AuthUnavailable,
      )
    }
    await expect(createGoTrue(TARGET, fakeFetch({}).impl).refresh('r')).rejects.toBeInstanceOf(
      AuthUnavailable,
    )
  })

  it('refuses a session whose token names a different user, and a redirected answer', async () => {
    const { userId, sessionId } = ids()
    const body = { ...sessionBody({ userId, sessionId }), user: { id: randomUUID() } }
    const mismatch = fakeFetch({
      [`POST ${TARGET.url}/auth/v1/token?grant_type=pkce`]: () => ({ status: 200, body }),
    })
    await expect(createGoTrue(TARGET, mismatch.impl).exchange('c', 'v')).rejects.toBeInstanceOf(
      AuthUnavailable,
    )
    const moved = fakeFetch({
      [`POST ${TARGET.url}/auth/v1/token?grant_type=pkce`]: () => ({
        status: 200,
        body: sessionBody({ userId, sessionId }),
        url: 'https://elsewhere.invalid/token',
      }),
    })
    await expect(createGoTrue(TARGET, moved.impl).exchange('c', 'v')).rejects.toBeInstanceOf(
      AuthUnavailable,
    )
  })

  it('revokes with the access token as bearer', async () => {
    const { impl, calls } = fakeFetch({
      [`POST ${TARGET.url}/auth/v1/logout?scope=local`]: () => ({ status: 204 }),
    })
    await createGoTrue(TARGET, impl).revoke('token-1')
    expect((calls[0]!.init.headers as Record<string, string>).authorization).toBe('Bearer token-1')
  })
})

describe('accessTokenClaims', () => {
  it('reads sub and session_id, tolerating non-ASCII metadata, refusing junk', () => {
    const { userId, sessionId } = ids()
    expect(accessTokenClaims(accessToken(userId, sessionId, { name: 'Zoë 🚀' }))).toEqual({
      sub: userId,
      sessionId,
    })
    expect(accessTokenClaims('a.b')).toBeNull()
    expect(accessTokenClaims(accessToken('not-a-uuid', sessionId))).toBeNull()
    expect(accessTokenClaims('a.%%%.c')).toBeNull()
  })
})
