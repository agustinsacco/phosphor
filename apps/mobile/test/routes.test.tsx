import { readFileSync } from 'node:fs'
import path from 'node:path'
import { isValidElement } from 'react'

// The real shell composes the native runtime; the route only mounts it.
jest.mock('../src/shell/WebShell', () => ({
  WebShell: function WebShell() {
    return null
  },
}))

describe('routes', () => {
  it('index renders the WebView shell', () => {
    const { WebShell } = jest.requireMock('../src/shell/WebShell')
    const IndexRoute = jest.requireActual('../app/index').default
    const element = IndexRoute()
    expect(isValidElement(element)).toBe(true)
    expect(element.type).toBe(WebShell)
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
