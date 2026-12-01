import { isAbsolute, relative, resolve } from 'node:path'
import type { Plugin, UserConfig } from 'vite'
import { browserRealm } from '../../../tools/vite/browser-realm'

const repoRoot = resolve(import.meta.dirname, '../../..')

/**
 * Trusted code the page must never bundle: the broker and native code (`apps/mobile/src`),
 * the remote adapter, Host transport and the protocol test fakes. The shared UI keeps
 * host-client's pure modules (lane ops, projection) only.
 */
export const REALM_DENIED = {
  broker: /^apps\/mobile\/(?!webview\/)/,
  testBridge: /^apps\/mobile\/webview\/e2e\//,
  remoteApi: /^libs\/remote-api\//,
  hostTransport:
    /^libs\/host-client\/src\/(?:connection|socket|remote-lanes|lane-stream|requests|handshake)\.ts$/,
  protocolFakes: /^libs\/shared\/src\/host-protocol-testing\//,
} as const

const realmRoot = import.meta.dirname
const bare = (source: string) => !/^(?:[./\0]|[a-zA-Z]:)/.test(source)

/**
 * Refuses a denied module after aliases and relative paths resolve. A realm file's npm import
 * resolves from the repository install the PWA bundles, never the React Native app's own.
 */
export function realmImportBan(denied: readonly RegExp[]): Plugin {
  return {
    name: 'realm-import-ban',
    enforce: 'pre',
    async resolveId(source, importer, options) {
      const from =
        importer && bare(source) && !relative(realmRoot, importer).startsWith('..')
          ? resolve(repoRoot, 'package.json')
          : importer
      const target = await this.resolve(source, from, { ...options, skipSelf: true })
      // Virtual ids (`\0…`) are Vite's own; only files can be trusted modules.
      if (target && isAbsolute(target.id)) {
        const path = relative(repoRoot, target.id.split('?')[0]!).replaceAll('\\', '/')
        if (denied.some((rule) => rule.test(path)))
          throw new Error(`Trusted module in the phone realm: ${path} (from ${importer})`)
      }
      return target
    },
  }
}

/** The packaged realm build; the e2e config reuses it with its own entry and denials. */
export function realmConfig(denied: readonly RegExp[], outDir: string): UserConfig {
  const shared = browserRealm(repoRoot, 'mobile')
  return {
    ...shared,
    // Vite dedupes from its root, which sits above the React Native app's own node_modules.
    // The ban plugin resolves this realm's npm imports from the repository install instead,
    // where the shared UI's own imports resolve: one copy of each, as in the PWA.
    resolve: { ...shared.resolve, dedupe: [] },
    plugins: [...(shared.plugins ?? []), realmImportBan(denied)],
    root: realmRoot,
    // The asset loaders mount the bundle at their origin's root (Android appassets, iOS scheme).
    base: '/',
    publicDir: false,
    logLevel: 'warn',
    // Never inline an asset as a data: URI: font-src stays 'self', as the PWA's policy reads.
    build: { outDir, emptyOutDir: true, sourcemap: false, assetsInlineLimit: 0 },
  }
}

export default realmConfig(Object.values(REALM_DENIED), resolve(realmRoot, 'dist'))
