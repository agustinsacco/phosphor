/**
 * The production composition loads under jest-expo's native module mocks and
 * reads its configuration from app.json. Behaviour is covered by the Vitest
 * suites in src/native.
 */
// jest-expo has no ExpoWidgets mock; devices autolink it on both platforms.
jest.mock('expo-widgets', () => ({ createLiveActivity: jest.fn() }))
// A build embeds the public config (`expo config --type public`), including `extra`.
jest.mock('expo-constants', () => ({
  __esModule: true,
  default: { expoConfig: jest.requireActual('../app.json').expo },
}))

jest.mock('expo-network', () => ({
  getNetworkStateAsync: jest.fn(async () => ({ isConnected: false })),
  addNetworkStateListener: jest.fn(() => ({ remove: jest.fn() })),
}))

describe('src/native', () => {
  it('composes a configured runtime from app.json without touching the network', async () => {
    const fetchSpy = jest.spyOn(globalThis, 'fetch')
    const { createNativeRuntime, nativeIntentPath } = jest.requireActual('../src/native')
    const handle = createNativeRuntime()
    expect(handle.configured).toBe(true)
    expect(handle.runtime.config.controlUrl).toBe('https://phosphor.saccolabs.com')
    expect(handle.runtime.account.state()).toEqual({ status: 'restoring' })
    expect(nativeIntentPath('phosphor://auth/callback?state=s&code=c')).toBe('/')
    handle.dispose()
    expect(fetchSpy).not.toHaveBeenCalled()
    fetchSpy.mockRestore()
  })
})
