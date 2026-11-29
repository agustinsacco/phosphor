import { isAbsolute, relative, resolve } from 'node:path'
import type { Alias, Plugin, UserConfig } from 'vite'
import { browserRealm } from '../../../tools/vite/browser-realm'

const repoRoot = resolve(import.meta.dirname, '../../..')

/**
 * Trusted code the page must never bundle: the broker and native code (`apps/mobile/src`),
 * the remote adapter, Host transport and the protocol test fakes. The shared UI keeps
 * host-client's pure modules (lane ops, projection) only.
 */
export const REALM_DENIED: readonly RegExp[] = [
  /^apps\/mobile\/(?!webview\/)/,
  /^apps\/mobile\/webview\/e2e\//,
  /^libs\/remote-api\//,
  /^libs\/host-client\/src\/(?:connection|socket|remote-lanes|lane-stream|requests|handshake)\.ts$/,
  /^libs\/shared\/src\/host-protocol-testing\//,
]

/** Refuses a denied module after aliases and relative paths resolve. */
export function realmImportBan(denied: readonly RegExp[]): Plugin {
  return {
    name: 'realm-import-ban',
    enforce: 'pre',
    async resolveId(source, importer, options) {
      const target = await this.resolve(source, importer, { ...options, skipSelf: true })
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
  // Vite dedupes from its root, and this root sits above the React Native app's own
  // node_modules. Pin each deduped package to the repository install the PWA bundles.
  const aliases = (shared.resolve?.alias ?? []) as Alias[]
  const pinned = (shared.resolve?.dedupe ?? [])
    .filter((name) => !aliases.some((alias) => alias.find === name))
    .map((name) => ({
      find: new RegExp(`^${name}(?=/|$)`),
      replacement: resolve(repoRoot, 'node_modules', name),
    }))
  return {
    ...shared,
    resolve: { ...shared.resolve, alias: [...pinned, ...aliases] },
    plugins: [...(shared.plugins ?? []), realmImportBan(denied)],
    root: import.meta.dirname,
    // The asset loaders mount the bundle at their origin's root (Android appassets, iOS scheme).
    base: '/',
    publicDir: false,
    logLevel: 'warn',
    build: { outDir, emptyOutDir: true, sourcemap: false },
  }
}

export default realmConfig(REALM_DENIED, resolve(import.meta.dirname, 'dist'))
