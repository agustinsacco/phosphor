import { readFileSync } from 'node:fs'
import { resolve, sep } from 'node:path'
import type { Plugin } from 'vite'
import { assertBrowserModule } from '../../../../tools/vite/build-policy'
import { REALM_DENIED, realmConfig } from '../vite.config.mts'

/** The packaged realm's policy, from its own document: the one copy both builds serve. */
export function realmPolicy(): string {
  const html = readFileSync(resolve(import.meta.dirname, '../index.html'), 'utf8')
  const policy = /http-equiv="Content-Security-Policy"\s+content="([^"]+)"/.exec(html)?.[1]
  if (!policy) throw new Error('The realm document has no Content-Security-Policy')
  return policy
}

export const evidence = resolve(process.env.REALM_E2E_EVIDENCE ?? '/tmp/phosphor-realm-e2e')
// The page half stays banned from the broker's native code; the fixture's trusted half
// (remote adapter, Host transport, fake Host) is what this entry adds.
const base = realmConfig([REALM_DENIED.broker], resolve(evidence, 'realm-build'))
const fixtures = resolve(import.meta.dirname, '__fixtures__') + sep

/** The shared browser policy for every module but this test entry's own fixtures. */
const testEntryBoundary: Plugin = {
  name: 'browser-boundary',
  generateBundle() {
    for (const id of this.getModuleIds()) if (!id.startsWith(fixtures)) assertBrowserModule(id)
  },
}

export default {
  ...base,
  plugins: base.plugins?.map((plugin) =>
    plugin && 'name' in plugin && plugin.name === 'browser-boundary' ? testEntryBoundary : plugin,
  ),
  root: resolve(import.meta.dirname, '__fixtures__'),
  build: {
    ...base.build,
    rollupOptions: { input: resolve(import.meta.dirname, '__fixtures__/index.html') },
  },
  preview: { headers: { 'Content-Security-Policy': realmPolicy() } },
}
