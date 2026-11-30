import { readFileSync } from 'node:fs'
import path from 'node:path'
import { isValidElement } from 'react'

jest.mock(
  '../src/ui/MobileApp',
  () => ({
    __esModule: true,
    default: function MobileApp() {
      return null
    },
  }),
  {
    virtual: true,
  },
)

// The real shell composes the native runtime; the route only picks which shell mounts.
jest.mock('../src/shell/WebShell', () => ({
  WebShell: function WebShell() {
    return null
  },
}))

const mockShell = jest.fn<'native' | 'web' | null, []>(() => 'native')
jest.mock('../src/native/expo-account-ports', () => ({
  nativeConfig: () => {
    const shell = mockShell()
    return shell && { shell }
  },
}))

describe('routes', () => {
  it('index renders the default MobileApp from src/ui', () => {
    const MobileApp = jest.requireMock('../src/ui/MobileApp').default
    const IndexRoute = jest.requireActual('../app/index').default
    for (const shell of ['native', null] as const) {
      mockShell.mockReturnValueOnce(shell)
      const element = IndexRoute()
      expect(isValidElement(element)).toBe(true)
      expect(element.type).toBe(MobileApp)
    }
  })

  it('index renders the WebView shell when shell is web', () => {
    const { WebShell } = jest.requireMock('../src/shell/WebShell')
    const IndexRoute = jest.requireActual('../app/index').default
    mockShell.mockReturnValueOnce('web')
    expect(IndexRoute().type).toBe(WebShell)
  })

  // The root layout adds no SafeAreaProvider because Expo Router's root mounts
  // one. If an upgrade drops it, app/_layout.tsx must add the provider.
  it("relies on Expo Router's root SafeAreaProvider", () => {
    const expoRoot = readFileSync(
      path.join(path.dirname(require.resolve('expo-router/package.json')), 'build/ExpoRoot.js'),
      'utf8',
    )
    expect(expoRoot).toMatch(/function AppWrapper[\s\S]*?SafeAreaProvider/)
    const layout = readFileSync(path.join(__dirname, '../app/_layout.tsx'), 'utf8')
    expect(layout).not.toMatch(/<SafeAreaProvider/)
  })
})
