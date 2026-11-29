import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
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

export default {
  ...base,
  root: resolve(import.meta.dirname, 'client'),
  build: {
    ...base.build,
    rollupOptions: { input: resolve(import.meta.dirname, 'client/index.html') },
  },
  preview: { headers: { 'Content-Security-Policy': realmPolicy() } },
}
