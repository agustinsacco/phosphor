import { resolve } from 'node:path'
import { browserRealm } from '../../tools/vite/browser-realm'

const root = resolve(import.meta.dirname, '../..')
const buildId = process.env.PHOSPHOR_BUILD_SHA ?? 'local'
if (buildId !== 'local' && !/^[a-f0-9]{40}$/.test(buildId)) throw new Error('Invalid web build SHA')
const config: ReturnType<typeof browserRealm> = {
  ...browserRealm(root, 'web'),
  define: { __WEB_BUILD_ID__: JSON.stringify(buildId) },
  build: {
    rollupOptions: {
      input: {
        app: resolve(import.meta.dirname, 'index.html'),
        sw: resolve(import.meta.dirname, 'src/service-worker.ts'),
      },
      output: {
        entryFileNames: (chunk) => (chunk.name === 'sw' ? 'sw.js' : 'assets/[name]-[hash].js'),
      },
    },
  },
}
export default config
