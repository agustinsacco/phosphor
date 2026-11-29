import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { relative, resolve } from 'node:path'
import type { Plugin, UserConfig } from 'vite'
import { assertBrowserModule } from './build-policy'
import { workspacePackageAliases } from './workspace-packages'

/** Enforce ownership after aliases and relative imports have been resolved. */
function foreignAppBoundary(root: string, app: string): Plugin {
  return {
    name: 'foreign-app-boundary',
    enforce: 'pre',
    async resolveId(source, importer, options) {
      const target = await this.resolve(source, importer, { ...options, skipSelf: true })
      if (target) {
        const path = relative(root, target.id).replaceAll('\\', '/')
        const owner = /^apps\/([^/]+)(?:\/|$)/.exec(path)?.[1]
        if (owner && owner !== app)
          throw new Error(`Foreign app module in ${app} realm: ${target.id}`)
      }
      return target
    },
  }
}

/** Shared browser build policy. The caller owns entries, public assets and deploy settings. */
export function browserRealm(root: string, app: string): UserConfig {
  return {
    plugins: [
      react(),
      tailwindcss(),
      foreignAppBoundary(root, app),
      {
        name: 'browser-boundary',
        generateBundle() {
          for (const id of this.getModuleIds()) {
            try {
              assertBrowserModule(id)
            } catch (error) {
              throw new Error(
                `${String(error)}; importers: ${this.getModuleInfo(id)
                  ?.importers.flatMap((parent) => this.getModuleInfo(parent)?.importers ?? [parent])
                  .join(', ')}; included: ${this.getModuleInfo(id)?.isIncluded}`,
                { cause: error },
              )
            }
          }
        },
      },
    ],
    resolve: {
      dedupe: ['react', 'react-dom', 'zustand', 'luxon', 'cron-parser'],
      alias: [
        ...workspacePackageAliases(root),
        ...Object.entries({
          // The package barrel also loads its Node-only file reader. Use the same
          // parser class directly, without shipping fs stubs to the browser.
          'cron-parser': resolve(root, 'node_modules/cron-parser/dist/CronExpressionParser.js'),
          '@': resolve(root, 'libs/client-ui/src'),
          '@shared': resolve(root, 'libs/shared/src'),
          '@phosphor/shared': resolve(root, 'libs/shared/src'),
          '@phosphor/host-client': resolve(root, 'libs/host-client/src'),
        }).map(([find, replacement]) => ({ find, replacement })),
      ],
    },
  }
}
