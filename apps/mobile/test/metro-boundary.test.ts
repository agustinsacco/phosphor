/**
 * @jest-environment node
 */
import path from 'node:path'
import {
  MobileBoundaryError,
  appRoot,
  repoRoot,
  resolveMobileRequest,
  watchFolders,
} from '../metro.boundary'

type Context = Parameters<typeof resolveMobileRequest>[0]

const fromApp = path.join(appRoot, 'src/data/session.ts')
const fromSharedLib = path.join(repoRoot, 'libs/shared/src/routines.ts')
const fromAppPackage = path.join(appRoot, 'node_modules/some-package/index.js')

/** Stands in for Metro's default resolver and records what it was asked. */
function fakeMetro(filePath = path.join(appRoot, 'node_modules/typebox/build/index.mjs')) {
  const calls: { origin: string; moduleName: string }[] = []
  const resolve = (context: Context, moduleName: string) => {
    calls.push({ origin: context.originModulePath, moduleName })
    return { type: 'sourceFile' as const, filePath }
  }
  return { calls, resolve }
}

const context = (originModulePath: string) => ({ originModulePath }) as unknown as Context

describe('resolveMobileRequest', () => {
  it('resolves shared package subpaths through their package exports', () => {
    const metro = fakeMetro()
    expect(
      resolveMobileRequest(context(fromApp), '@phosphor/shared/rpc', 'ios', metro.resolve),
    ).toEqual({
      type: 'sourceFile',
      filePath: path.join(repoRoot, 'libs/shared/src/rpc.ts'),
    })
    expect(
      resolveMobileRequest(
        context(fromApp),
        '@phosphor/host-client/connection',
        'android',
        metro.resolve,
      ),
    ).toEqual({
      type: 'sourceFile',
      filePath: path.join(repoRoot, 'libs/host-client/src/connection.ts'),
    })
    expect(metro.calls).toEqual([])
  })

  it('refuses a subpath the package does not export', () => {
    expect(() =>
      resolveMobileRequest(
        context(fromApp),
        '@phosphor/host-client/handshake',
        'ios',
        fakeMetro().resolve,
      ),
    ).toThrow(/does not export "\.\/handshake"/)
  })

  it('refuses test-only exports', () => {
    expect(() =>
      resolveMobileRequest(
        context(fromApp),
        '@phosphor/shared/host-protocol-testing',
        'ios',
        fakeMetro().resolve,
      ),
    ).toThrow(/test-only code/)
  })

  it.each([
    '@phosphor/session-runtime/pi/pi-paths',
    '@phosphor/client-ui/x',
    '@/stores/sessions',
    '@shared/rpc',
  ])('refuses %s, which is not shared with mobile', (moduleName) => {
    expect(() =>
      resolveMobileRequest(context(fromApp), moduleName, 'ios', fakeMetro().resolve),
    ).toThrow(MobileBoundaryError)
  })

  it.each(['node:crypto', 'fs', 'child_process'])(
    'refuses the Node built-in %s from app and library source',
    (moduleName) => {
      expect(() =>
        resolveMobileRequest(context(fromApp), moduleName, 'ios', fakeMetro().resolve),
      ).toThrow(/Node built-ins/)
      expect(() =>
        resolveMobileRequest(context(fromSharedLib), moduleName, 'ios', fakeMetro().resolve),
      ).toThrow(/Node built-ins/)
    },
  )

  it("leaves an npm package's own optional Node requires to Metro", () => {
    const metro = fakeMetro(path.join(appRoot, 'node_modules/some-package/shim.js'))
    resolveMobileRequest(context(fromAppPackage), 'crypto', 'ios', metro.resolve)
    expect(metro.calls).toEqual([{ origin: fromAppPackage, moduleName: 'crypto' }])
  })

  it("resolves a shared package's npm imports from the mobile install", () => {
    const metro = fakeMetro()
    resolveMobileRequest(context(fromSharedLib), 'typebox', 'ios', metro.resolve)
    expect(metro.calls).toEqual([
      { origin: path.join(appRoot, 'package.json'), moduleName: 'typebox' },
    ])
  })

  it('keeps relative imports relative to their own file', () => {
    const metro = fakeMetro(path.join(repoRoot, 'libs/shared/src/host-grant.ts'))
    resolveMobileRequest(context(fromSharedLib), './host-grant', 'ios', metro.resolve)
    expect(metro.calls).toEqual([{ origin: fromSharedLib, moduleName: './host-grant' }])
  })

  it.each([
    ['another library', path.join(repoRoot, 'libs/session-runtime/src/pi/pi-paths.ts')],
    ['another app', path.join(repoRoot, 'apps/host/src/main.ts')],
    ['a node_modules above the app', path.join(repoRoot, 'node_modules/typebox/build/index.mjs')],
    ['a shared test file', path.join(repoRoot, 'libs/shared/src/rpc.test.ts')],
  ])('refuses a resolution that lands in %s', (_, filePath) => {
    expect(() =>
      resolveMobileRequest(
        context(fromSharedLib),
        '../anything',
        'ios',
        fakeMetro(filePath).resolve,
      ),
    ).toThrow(MobileBoundaryError)
  })

  it('watches only the three shared packages', () => {
    expect(watchFolders.map((dir) => path.relative(repoRoot, dir)).sort()).toEqual([
      'libs/host-client',
      'libs/remote-api',
      'libs/shared',
    ])
  })

  it('admits @phosphor/remote-api exports for the broker', () => {
    const metro = fakeMetro()
    expect(
      resolveMobileRequest(context(fromApp), '@phosphor/remote-api', 'android', metro.resolve),
    ).toEqual({ type: 'sourceFile', filePath: path.join(repoRoot, 'libs/remote-api/src/index.ts') })
  })

  it('still refuses @phosphor/client-ui: the shared UI runs only in the WebView realm', () => {
    expect(() =>
      resolveMobileRequest(
        context(fromApp),
        '@phosphor/client-ui/compact',
        'ios',
        fakeMetro().resolve,
      ),
    ).toThrow(/only @phosphor\/shared, @phosphor\/host-client and @phosphor\/remote-api/)
  })

  it('refuses the WebView realm sources and build: Vite bundles them separately', () => {
    for (const file of ['webview/main.tsx', 'webview/dist/assets/index.js'])
      expect(() =>
        resolveMobileRequest(
          context(fromApp),
          '../anything',
          'ios',
          fakeMetro(path.join(appRoot, file)).resolve,
        ),
      ).toThrow(/WebView realm/)
  })
})
