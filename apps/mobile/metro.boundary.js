/* global require, module, __dirname */
/* eslint-disable @typescript-eslint/no-require-imports -- CommonJS: Metro and Jest load this file with require(). */
// The only repository code the mobile bundle may reach, and how it is reached.
// Plain CommonJS so metro.config.js and Jest load the same rules.
const { builtinModules } = require('node:module')
const { readFileSync } = require('node:fs')
const path = require('node:path')

const appRoot = __dirname
const repoRoot = path.resolve(appRoot, '../..')

/** Workspace packages Metro may bundle, resolved through their package.json `exports`. */
const SHARED_PACKAGES = Object.freeze({
  '@phosphor/shared': path.join(repoRoot, 'libs/shared'),
  '@phosphor/host-client': path.join(repoRoot, 'libs/host-client'),
  '@phosphor/remote-api': path.join(repoRoot, 'libs/remote-api'),
})
/** The WebView realm: Vite bundles it into its own document; Metro never loads it. */
const realmRoot = path.join(appRoot, 'webview')

const NODE_BUILTINS = new Set(builtinModules.flatMap((name) => [name, `node:${name}`]))

// Test-only code is exported for other suites, never for an app bundle.
const TEST_ONLY = /(?:\.test\.[cm]?[jt]sx?$|\/__fixtures__\/|\/host-protocol-testing\/)/

class MobileBoundaryError extends Error {
  constructor(moduleName, origin, why) {
    super(
      `apps/mobile may not import "${moduleName}" (from ${path.relative(repoRoot, origin)}): ${why}. ` +
        'See apps/mobile/README.md#code-boundaries.',
    )
    this.name = 'MobileBoundaryError'
  }
}

const exportsCache = new Map()
function packageExports(root) {
  let exports = exportsCache.get(root)
  if (!exports) {
    exports = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).exports ?? {}
    exportsCache.set(root, exports)
  }
  return exports
}

/** `@phosphor/shared/rpc` -> absolute source file, or null when not a shared package. */
function sharedPackageFile(moduleName, origin) {
  for (const [name, root] of Object.entries(SHARED_PACKAGES)) {
    if (moduleName !== name && !moduleName.startsWith(`${name}/`)) continue
    const subpath = `.${moduleName.slice(name.length)}`
    const target = packageExports(root)[subpath]
    const file = typeof target === 'string' ? target : target?.default
    if (typeof file !== 'string') {
      throw new MobileBoundaryError(moduleName, origin, `${name} does not export "${subpath}"`)
    }
    return path.join(root, file)
  }
  return null
}

const inside = (file, dir) => {
  const rel = path.relative(dir, file)
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
}

/** Where a resolved file may live: this app (and its own node_modules) or a shared package's src/. */
function assertAllowedFile(filePath, moduleName, origin) {
  const allowed =
    inside(filePath, appRoot) ||
    Object.values(SHARED_PACKAGES).some((root) => inside(filePath, path.join(root, 'src')))
  if (inside(filePath, realmRoot)) {
    throw new MobileBoundaryError(
      moduleName,
      origin,
      'the WebView realm is a separate bundle, reached only over the bridge',
    )
  }
  if (!allowed) {
    throw new MobileBoundaryError(
      moduleName,
      origin,
      `resolves to ${path.relative(repoRoot, filePath)}, outside apps/mobile and the shared packages' src`,
    )
  }
  if (inside(filePath, appRoot) && filePath.includes(`${path.sep}node_modules${path.sep}`)) return
  if (TEST_ONLY.test(filePath.split(path.sep).join('/'))) {
    throw new MobileBoundaryError(moduleName, origin, 'test-only code is not bundled')
  }
}

const isBare = (moduleName) => !moduleName.startsWith('.') && !path.isAbsolute(moduleName)

/**
 * Metro `resolver.resolveRequest`. `resolve` is Metro's default resolver
 * (`context.resolveRequest`); it is a parameter so tests can stand in for Metro.
 */
function resolveMobileRequest(context, moduleName, platform, resolve = context.resolveRequest) {
  const origin = context.originModulePath
  // npm packages keep Metro's own handling of optional Node requires.
  const fromSource = !origin.includes(`${path.sep}node_modules${path.sep}`)
  if (fromSource && (NODE_BUILTINS.has(moduleName) || moduleName.startsWith('node:'))) {
    throw new MobileBoundaryError(moduleName, origin, 'Node built-ins do not exist in React Native')
  }
  const sharedFile = sharedPackageFile(moduleName, origin)
  if (sharedFile) {
    assertAllowedFile(sharedFile, moduleName, origin)
    return { type: 'sourceFile', filePath: sharedFile }
  }
  if (/^(?:@phosphor\/|@shared\/|@\/)/.test(moduleName)) {
    throw new MobileBoundaryError(
      moduleName,
      origin,
      'only @phosphor/shared, @phosphor/host-client and @phosphor/remote-api are shared with mobile',
    )
  }
  // A shared package's npm imports resolve from this app's install, never from
  // whatever node_modules happens to sit above libs/ in this checkout.
  const fromLibrary = !inside(origin, appRoot)
  const resolution = resolve(
    fromLibrary && isBare(moduleName)
      ? { ...context, originModulePath: path.join(appRoot, 'package.json') }
      : context,
    moduleName,
    platform,
  )
  if (resolution.type === 'sourceFile') assertAllowedFile(resolution.filePath, moduleName, origin)
  if (resolution.type === 'assetFiles') {
    for (const file of resolution.filePaths) assertAllowedFile(file, moduleName, origin)
  }
  return resolution
}

/** Directories Metro must watch: the shared packages, never the whole repository. */
const watchFolders = Object.values(SHARED_PACKAGES)

module.exports = {
  MobileBoundaryError,
  SHARED_PACKAGES,
  appRoot,
  realmRoot,
  repoRoot,
  resolveMobileRequest,
  watchFolders,
}
