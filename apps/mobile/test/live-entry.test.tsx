import { act } from 'react'
import { createRoot } from 'test-renderer'
import MobileApp from '../src/ui/MobileApp'
jest.mock('expo-widgets', () => ({ createLiveActivity: jest.fn() }))
jest.mock('expo-constants', () => ({
  __esModule: true,
  default: { expoConfig: jest.requireActual('../app.json').expo },
}))
jest.mock('expo-network', () => ({
  getNetworkStateAsync: jest.fn(async () => ({ isConnected: false })),
  addNetworkStateListener: jest.fn(() => ({ remove: jest.fn() })),
}))
jest.mock('expo-secure-store', () => ({ getItemAsync: jest.fn(async () => null) }))
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: 'View',
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}))
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
test('default entry restores an empty device to configured GitHub sign-in with no sample and no network', async () => {
  const deny = jest
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(new Error('No network in entry tests'))
  const root = createRoot()
  try {
    await act(async () => root.render(<MobileApp />))
    const text = root.container
      .queryAll(() => true)
      .flatMap((n) => n.children.filter((c) => typeof c === 'string'))
      .join(' ')
    expect(text).toContain('Sign in with GitHub')
    expect(text).not.toContain('Local preview')
    expect(deny).not.toHaveBeenCalled()
  } finally {
    await act(async () => root.unmount())
    deny.mockRestore()
  }
})
