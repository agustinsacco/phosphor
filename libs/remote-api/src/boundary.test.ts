import { resolve } from 'node:path'
import { build } from 'esbuild'
import { ESLint } from 'eslint'
import { expect, it } from 'vitest'

const root = resolve(import.meta.dirname, '../../..')

it('bundles the remote adapter without Node, apps, client-ui or browser effects', async () => {
  const result = await build({
    absWorkingDir: root,
    entryPoints: ['libs/remote-api/src/index.ts'],
    tsconfig: 'libs/remote-api/tsconfig.json',
    platform: 'browser',
    bundle: true,
    write: false,
    metafile: true,
  })
  expect(Object.values(result.metafile.outputs).flatMap((out) => out.imports)).toEqual([])
  for (const input of Object.keys(result.metafile.inputs))
    expect(input).toMatch(
      /^(?:node_modules\/typebox\/|libs\/(remote-api|host-client|shared)\/src\/)/,
    )
  expect(
    Object.keys(result.metafile.inputs).some((input) =>
      /(?:browser-image-clipboard|download|host-protocol-testing)\.ts$/.test(input),
    ),
  ).toBe(false)
})

it('the lint boundary rejects app, UI and Node imports and the browser-only globals', async () => {
  const lint = new ESLint({ cwd: root })
  const [finding] = await lint.lintText(
    `
    export { foo } from '../../../apps/web/src/platform/control'
    export { bar } from '@phosphor/client-ui/compact'
    export { readFile } from 'fs/promises'
    export const browserGlobals = [document, window, globalThis.localStorage, location,
      globalThis.navigator, Blob, BroadcastChannel, Notification]
    export const browserUrl = [URL.createObjectURL, URL.revokeObjectURL]
  `,
    { filePath: 'libs/remote-api/src/restricted-example.ts' },
  )
  expect(finding?.messages.map(({ ruleId }) => ruleId)).toEqual([
    ...Array(3).fill('no-restricted-imports'),
    ...Array(8).fill('no-restricted-globals'),
    ...Array(2).fill('no-restricted-properties'),
  ])
})
