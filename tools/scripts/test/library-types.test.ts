import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

const root = resolve(import.meta.dirname, '../../..')
const homes = [
  {
    directory: 'libs/shared',
    source: 'src',
    existing: ['src/package-boundary.test.ts', 'src/host-protocol-testing/conformance.ts'],
    extraRoots: [],
  },
  {
    directory: 'libs/pi-extensions',
    source: 'pi-ext',
    existing: ['pi-ext/context-budget.test.ts', 'pi-ext/optional/permission-gate.test.ts'],
    extraRoots: [],
  },
  {
    directory: 'libs/session-runtime',
    source: 'src',
    existing: ['src/pi/boundary.test.ts', 'src/pi/session-path-lock.ts'],
    extraRoots: [],
  },
  {
    directory: 'apps/host',
    source: 'src',
    existing: ['src/commands/setup.test.ts', 'scripts/output.test.ts'],
    extraRoots: ['scripts'],
  },
  {
    directory: 'apps/control',
    source: 'src',
    existing: ['src/main.ts', 'scripts/build.test.ts'],
    extraRoots: ['scripts'],
  },
]

function parseConfig(path: string) {
  const config = ts.getParsedCommandLineOfConfigFile(
    path,
    {},
    {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic(diagnostic) {
        throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'))
      },
    },
  )
  if (!config) throw new Error(`Could not parse ${path}`)
  expect(config.errors).toEqual([])
  return config
}

function write(path: string, contents: string) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, contents)
}

describe.each(homes)('$directory/tsconfig.json', (home) => {
  const configPath = resolve(root, home.directory, 'tsconfig.json')

  it('owns existing tests and helpers with strict noEmit options', () => {
    const config = parseConfig(configPath)
    expect(config.options.strict).toBe(true)
    expect(config.options.noEmit).toBe(true)
    expect(config.options.target).toBe(ts.ScriptTarget.ES2023)
    expect(config.options.types).toContain('node')
    for (const path of home.existing)
      expect(config.fileNames).toContain(resolve(root, home.directory, path))
  })

  // One real TypeScript Program per project. A quiet machine needs seconds for
  // it, and the three Linux runners share one host, so this carries its own
  // budget instead of the 5s default.
  it('checks bad contracts in both test layouts and their unimported helpers', () => {
    const fixture = mkdtempSync(join(tmpdir(), 'phosphor-library-types-'))
    try {
      // Mirror the real config tree so inherited paths and include patterns are unchanged.
      write(
        join(fixture, 'tsconfig.base.json'),
        readFileSync(join(root, 'tsconfig.base.json'), 'utf8'),
      )
      symlinkSync(join(root, 'node_modules'), join(fixture, 'node_modules'), 'dir')
      const directory = join(fixture, home.directory)
      write(join(directory, 'tsconfig.json'), readFileSync(configPath, 'utf8'))
      const roots = [home.source, 'test', ...home.extraRoots]
      const paths = roots.flatMap((path) => [
        `${path}/nested/contract.test.ts`,
        `${path}/nested/helper.ts`,
      ])
      const contract = JSON.stringify(join(root, 'libs/shared/src/rpc.ts'))
      for (const path of paths)
        write(
          join(directory, path),
          `import type { ThinkingLevel } from ${contract}\nexport const invalid: ThinkingLevel = 'not-a-level'\n`,
        )
      write(join(directory, 'outside/ignored.ts'), 'export const invalid: number = "wrong"')
      const config = parseConfig(join(directory, 'tsconfig.json'))
      expect(config.fileNames.map((path) => relative(directory, path)).sort()).toEqual(paths.sort())
      const program = ts.createProgram(config.fileNames, config.options)
      expect(program.getOptionsDiagnostics()).toEqual([])
      expect(program.getSyntacticDiagnostics()).toEqual([])
      const errors = program.getSemanticDiagnostics()
      expect(errors).toHaveLength(paths.length)
      for (const path of paths)
        expect(
          errors.filter((error) => error.file?.fileName === join(directory, path)),
          path,
        ).toEqual([
          expect.objectContaining({
            code: 2322,
            messageText: expect.stringContaining('not-a-level'),
          }),
        ])
    } finally {
      rmSync(fixture, { recursive: true, force: true })
    }
  }, 30_000)
})

// The whole Host program, script tests included: the widest of these budgets,
// because it is the largest program the suite builds.
it('allows only the Host build modules imported by its TypeScript script tests', () => {
  const config = parseConfig(resolve(root, 'apps/host/tsconfig.json'))
  expect(config.options.allowJs).toBe(true)
  expect(config.options.checkJs).not.toBe(true)
  expect(config.options.maxNodeModuleJsDepth ?? 0).toBe(0)
  const program = ts.createProgram(config.fileNames, config.options)
  const javascript = program
    .getSourceFiles()
    .map((file) => relative(root, file.fileName).replaceAll('\\', '/'))
    .filter((path) => !path.includes('node_modules/') && /\.(c|m)?js$/.test(path))
  expect(javascript.sort()).toEqual([
    'apps/host/scripts/brain-package-files.mjs',
    'apps/host/scripts/build-brain.mjs',
    'apps/host/scripts/build-bundle.mjs',
    'apps/host/scripts/build-info.mjs',
    'apps/host/scripts/build-resources.mjs',
    'apps/host/scripts/output.mjs',
    // The fake pi's modules, which their own unit tests import (HB-33, HB-34).
    'apps/host/src/__fixtures__/fake-pi/commands.cjs',
    'apps/host/src/__fixtures__/fake-pi/persistence.cjs',
    'apps/host/src/__fixtures__/fake-pi/tools.cjs',
    'apps/host/src/__fixtures__/fake-pi/turns.cjs',
    'tools/host-release/build-native.mjs',
    'tools/host-release/common.mjs',
    'tools/host-release/native-stage.mjs',
    'tools/scripts/build-brain-extensions.mjs',
  ])
}, 60_000)
