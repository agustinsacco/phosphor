import { fetch as expoFetch } from 'expo/fetch'
import { createNativeRuntime } from '../src/native'

jest.mock('expo-widgets', () => ({ createLiveActivity: jest.fn() }))
jest.mock('expo-constants', () => ({
  __esModule: true,
  default: {
    expoConfig: {
      extra: {
        phosphor: {
          controlUrl: 'https://control.fixture.invalid',
          supabase: { url: 'https://auth.fixture.invalid', key: 'sb_publishable_fixturefixture' },
          nativePush: false,
        },
      },
    },
  },
}))
jest.mock('expo-network', () => ({
  getNetworkStateAsync: jest.fn(async () => ({ isConnected: false })),
  addNetworkStateListener: jest.fn(() => ({ remove: jest.fn() })),
}))
jest.mock('expo/fetch', () => ({ fetch: jest.fn() }))
jest.mock('../src/native/expo-account-ports', () => ({
  ...jest.requireActual('../src/native/expo-account-ports'),
  platformSecureStore: {
    getItem: async () =>
      JSON.stringify({
        v: 1,
        refreshToken: 'fixture-refresh-token',
        userId: 'db4718a7-35c1-4541-9680-d8bf1480a05b',
        sessionId: 'b87d3872-18bf-4461-8845-e6259b157bc6',
        clientId: null,
      }),
  },
}))

it('uses the no-follow native transport; a redirect never reaches a second URL', async () => {
  const redirect = 'https://redirect.fixture.invalid/receive'
  const visited: string[] = []
  const native = jest.mocked(expoFetch).mockImplementation(async (input, init) => {
    visited.push(String(input))
    if (init?.redirect !== 'error') visited.push(redirect)
    throw new Error('Redirect refused')
  })
  const original = Object.getOwnPropertyDescriptor(globalThis, 'fetch')!
  const legacy = jest.fn(async (input: unknown) => {
    visited.push(String(input), redirect) // React Native XHR follows regardless of init.redirect.
    throw new Error('No fixture at redirect target')
  })
  Object.defineProperty(globalThis, 'fetch', { configurable: true, value: legacy })
  const handle = createNativeRuntime()
  try {
    if (!handle.configured) throw new Error('Expected the fixture config')
    await handle.runtime.account.restore()
    expect(native).toHaveBeenCalledTimes(1)
    expect(legacy).not.toHaveBeenCalled()
    expect(visited).toEqual([expect.stringContaining('/auth/v1/token')])
  } finally {
    if (handle.configured) handle.dispose()
    Object.defineProperty(globalThis, 'fetch', original)
  }
})
