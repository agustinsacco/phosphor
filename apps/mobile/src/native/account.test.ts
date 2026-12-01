import { randomUUID } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { nodeRandom } from './__fixtures__/auth'
import { createNativeAccount, type NativeAccountPorts } from './account'
import { AuthRefused, AuthUnavailable, type AuthSession, type GoTrue } from './gotrue'
import { createSessionVault, VAULT_KEY, type SecureKeyValue } from './session-vault'

function memoryStore(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial))
  const store: SecureKeyValue & { data: Map<string, string>; failSet?: boolean } = {
    data,
    getItem: async (key) => data.get(key) ?? null,
    async setItem(key, value) {
      if (store.failSet) throw new Error('keychain refused')
      data.set(key, value)
    },
    deleteItem: async (key) => void data.delete(key),
  }
  return store
}

const userId = randomUUID()
const sessionId = randomUUID()
let serial = 0
function session(overrides: Partial<AuthSession> = {}): AuthSession {
  serial++
  return {
    accessToken: `access-${serial}`,
    refreshToken: `refresh-${serial}`,
    expiresAt: 10_000_000,
    sessionId,
    user: { id: userId, login: 'octo-fixture', name: null },
    ...overrides,
  }
}

function setup(
  options: { store?: ReturnType<typeof memoryStore>; callback?: (url: string) => string } = {},
) {
  const store = options.store ?? memoryStore()
  const auth = {
    authorizeUrl: vi.fn(
      (redirect: string) => `https://auth.fixture.invalid/?r=${encodeURIComponent(redirect)}`,
    ),
    exchange: vi.fn(async () => session()),
    refresh: vi.fn(async () => session()),
    revoke: vi.fn(async () => undefined),
  } satisfies GoTrue
  const revokeClient = vi.fn(async () => undefined)
  const ports: NativeAccountPorts = {
    auth,
    vault: createSessionVault(store),
    random: nodeRandom,
    openAuthSession: vi.fn(async (_url: string, redirect: string) => ({
      type: 'success' as const,
      url: options.callback ? options.callback(redirect) : `${redirect}&code=fixture-code`,
    })),
    revokeClient,
    now: () => 1_000,
  }
  return { account: createNativeAccount(ports), auth, store, ports, revokeClient }
}

const remembered = (refreshToken: string, clientId: string | null = null) =>
  JSON.stringify({ v: 1, refreshToken, userId, sessionId, clientId })
const vaulted = (store: ReturnType<typeof memoryStore>) =>
  JSON.parse(store.data.get(VAULT_KEY) ?? 'null') as {
    refreshToken: string
    clientId: string | null
  } | null

describe('native account: sign-in', () => {
  it('runs PKCE in the system browser, then remembers only the refresh token and ids', async () => {
    const { account, auth, store } = setup()
    await account.restore()
    expect(account.state()).toEqual({ status: 'signed-out' })
    const state = await account.signIn()
    expect(state).toMatchObject({ status: 'signed-in', remembered: true, sessionId })
    expect(auth.exchange).toHaveBeenCalledWith('fixture-code', expect.stringMatching(/^[\w-]{43}$/))
    expect(Object.keys(vaulted(store)!).sort()).toEqual(
      ['clientId', 'refreshToken', 'sessionId', 'userId', 'v'].sort(),
    )
    expect(store.data.get(VAULT_KEY)).not.toContain('access-')
    expect(account.session()).toEqual({ ownerId: userId, sessionId, clientId: null })
  })

  it('refuses a callback for another state and never exchanges it', async () => {
    const { account, auth } = setup({
      callback: () => 'phosphor://auth/callback?state=forged&code=x',
    })
    await account.restore()
    expect(await account.signIn()).toMatchObject({
      status: 'signed-out',
      message: expect.stringMatching(/did not match/),
    })
    expect(auth.exchange).not.toHaveBeenCalled()
  })

  it('revokes a session that finishes exchanging after the person cancelled', async () => {
    const { account, auth, store } = setup()
    await account.restore()
    let finish!: (value: AuthSession) => void
    auth.exchange.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)))
    const signing = account.signIn()
    await vi.waitFor(() => expect(auth.exchange).toHaveBeenCalled())
    account.cancelSignIn()
    const late = session()
    finish(late)
    await signing
    expect(account.state()).toEqual({ status: 'signed-out' })
    expect(auth.revoke).toHaveBeenCalledWith(late.accessToken)
    expect(store.data.has(VAULT_KEY)).toBe(false)
  })

  it('keeps an unremembered session in memory when the keychain refuses', async () => {
    const store = memoryStore()
    store.failSet = true
    const { account } = setup({ store })
    await account.restore()
    expect(await account.signIn()).toMatchObject({ status: 'signed-in', remembered: false })
  })
})

describe('native account: restore and rotation', () => {
  it('rotates the remembered token on restore and saves the new one first', async () => {
    const store = memoryStore({ [VAULT_KEY]: remembered('old-refresh', randomUUID()) })
    const { account, auth } = setup({ store })
    const clientId = vaulted(store)!.clientId
    await account.restore()
    expect(auth.refresh).toHaveBeenCalledWith('old-refresh')
    expect(account.state()).toMatchObject({ status: 'signed-in', user: { login: 'octo-fixture' } })
    expect(vaulted(store)).toMatchObject({
      refreshToken: expect.stringMatching(/^refresh-/),
      clientId,
    })
    expect(await account.accessToken()).toEqual({
      ok: true,
      token: expect.stringMatching(/^access-/),
    })
  })

  it('stays signed in offline and retries on the next token request', async () => {
    const store = memoryStore({ [VAULT_KEY]: remembered('kept') })
    const { account, auth } = setup({ store })
    auth.refresh.mockRejectedValueOnce(new AuthUnavailable('offline'))
    await account.restore()
    expect(account.state()).toMatchObject({ status: 'signed-in' })
    expect(vaulted(store)!.refreshToken).toBe('kept')
    expect((await account.accessToken()).ok).toBe(true)
  })

  it('ends the session and forgets the token when Supabase refuses it', async () => {
    const store = memoryStore({ [VAULT_KEY]: remembered('revoked') })
    const { account, auth } = setup({ store })
    auth.refresh.mockRejectedValueOnce(new AuthRefused(400, 'refresh_token_not_found'))
    await account.restore()
    expect(account.state()).toEqual({ status: 'signed-out', message: expect.any(String) })
    expect(store.data.has(VAULT_KEY)).toBe(false)
  })

  it('refreshes once for concurrent callers, and again only when forced', async () => {
    const store = memoryStore({ [VAULT_KEY]: remembered('r0') })
    const { account, auth } = setup({ store })
    auth.refresh.mockRejectedValueOnce(new AuthUnavailable('offline'))
    await account.restore()
    const [a, b] = await Promise.all([account.accessToken(), account.accessToken()])
    expect(a).toEqual(b)
    expect(auth.refresh).toHaveBeenCalledTimes(2)
    await account.accessToken()
    expect(auth.refresh).toHaveBeenCalledTimes(2)
    await account.unauthorized()
    expect(auth.refresh).toHaveBeenCalledTimes(3)
  })

  it('drops a corrupt vault entry', async () => {
    const store = memoryStore({ [VAULT_KEY]: '{"v":2}' })
    const { account } = setup({ store })
    expect(await account.restore()).toEqual({ status: 'signed-out' })
    expect(store.data.has(VAULT_KEY)).toBe(false)
  })
})

describe('native account: sign-out', () => {
  it('forgets locally first, then revokes the client and the Supabase session', async () => {
    const { account, auth, store, revokeClient } = setup()
    await account.restore()
    await account.signIn()
    const clientId = randomUUID()
    await account.setClientId(clientId)
    expect(vaulted(store)!.clientId).toBe(clientId)
    await account.signOut()
    expect(account.state()).toEqual({ status: 'signed-out' })
    expect(store.data.has(VAULT_KEY)).toBe(false)
    expect(revokeClient).toHaveBeenCalledWith(expect.stringMatching(/^access-/), clientId)
    expect(auth.revoke).toHaveBeenCalled()
    expect(account.session()).toBeNull()
  })

  it('leaves no token behind when sign-out lands while a rotation is being saved', async () => {
    const store = memoryStore({ [VAULT_KEY]: remembered('r0') })
    const { account, auth } = setup({ store })
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    const setItem = store.setItem
    store.setItem = async (key, value) => {
      await gate
      return setItem(key, value)
    }
    auth.refresh.mockImplementationOnce(async () => session())
    const restoring = account.restore()
    await vi.waitFor(() => expect(auth.refresh).toHaveBeenCalled())
    const out = account.signOut()
    release()
    await Promise.all([restoring, out])
    expect(store.data.has(VAULT_KEY)).toBe(false)
    expect(account.state()).toEqual({ status: 'signed-out' })
  })
})
