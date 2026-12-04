import { execFileSync } from 'node:child_process'
import {
  existsSync,
  lstatSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
  mkdirSync,
} from 'node:fs'
import { createRequire, isBuiltin } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve, relative } from 'node:path'
import { build } from 'esbuild'
import { describe, expect, it } from 'vitest'

const root = resolve(import.meta.dirname, '../..')
const json = (path: string) => JSON.parse(readFileSync(path, 'utf8'))
const nodeLibraries = [
  'libs/shared',
  'libs/session-runtime',
  'libs/host-client',
  'libs/pi-extensions',
  'libs/memory-engine',
  'libs/brain-client',
  'libs/brain-runtime',
]
// remote-api and client-ui are browser/Hermes libraries: shared sources, never Node-installed.
const libraries = [
  ...nodeLibraries.slice(0, 3),
  'libs/remote-api',
  nodeLibraries[3]!,
  'libs/client-ui',
  ...nodeLibraries.slice(4),
]

describe('workspace installation closure', () => {
  it('shares only source libraries, never the native Desktop or independently locked site', () => {
    const manifest = json(join(root, 'package.json'))
    expect(manifest.workspaces).toEqual(libraries)
    expect(manifest.scripts.postinstall).toBe(
      'npm ci --prefix apps/desktop && npm ci --prefix apps/control && npm ci --prefix apps/web',
    )
    const lock = json(join(root, 'package-lock.json'))
    const require = createRequire(join(root, 'package.json'))
    for (const library of libraries) {
      const source = json(join(root, library, 'package.json'))
      const link = join(root, 'node_modules', source.name)
      expect(lock.packages[`node_modules/${source.name}`]).toEqual({
        resolved: library,
        link: true,
      })
      expect(realpathSync(link)).toBe(join(root, library))
      const [subpath, entry] = Object.entries(source.exports)[0] as [
        string,
        string | { default: string },
      ]
      const specifier = subpath === '.' ? source.name : `${source.name}/${subpath.slice(2)}`
      expect(require.resolve(specifier)).toBe(
        join(root, library, typeof entry === 'string' ? entry : entry.default),
      )
    }
    for (const app of ['apps/desktop', 'apps/control', 'apps/site', 'apps/web']) {
      expect(lock.packages[app]).toBeUndefined()
      expect(existsSync(join(root, app, 'package-lock.json'))).toBe(true)
    }
    for (const dependency of ['electron', 'node-pty', '@electron/rebuild']) {
      expect(existsSync(join(root, 'node_modules', dependency))).toBe(false)
    }
    expect(lstatSync(join(root, 'node_modules')).isSymbolicLink()).toBe(false)
  })

  it('declares directly imported Playwright tooling and app builder test APIs at retained versions', () => {
    const tooling = json(join(root, 'package.json'))
    const require = createRequire(join(root, 'package.json'))
    for (const name of ['playwright', 'playwright-core']) {
      expect(tooling.devDependencies[name]).toBe('1.62.1')
      const path = require.resolve(`${name}/package.json`)
      expect(path).toBe(join(root, 'node_modules', name, 'package.json'))
      expect(json(path).version).toBe('1.62.1')
    }
    const app = join(root, 'apps/desktop')
    expect(json(join(app, 'package.json')).devDependencies['app-builder-lib']).toBe('26.15.3')
    const appRequire = createRequire(join(app, 'package.json'))
    expect(appRequire.resolve('app-builder-lib/package.json')).toBe(
      join(app, 'node_modules/app-builder-lib/package.json'),
    )
  })

  it('records the Brain runtime workspace and its direct source dependencies in the lock', () => {
    const source = json(join(root, 'libs/brain-runtime/package.json'))
    expect(source.dependencies).toEqual({
      '@phosphor/shared': '0.0.0',
      '@phosphor/session-runtime': '0.0.0',
      '@phosphor/memory-engine': '0.0.0',
      '@phosphor/brain-client': '0.0.0',
    })
    const lock = json(join(root, 'package-lock.json'))
    expect(lock.packages[''].workspaces).toEqual(libraries)
    expect(lock.packages['libs/brain-runtime']).toEqual({
      name: source.name,
      version: source.version,
      dependencies: source.dependencies,
    })
    expect(lock.packages['node_modules/@phosphor/brain-runtime']).toEqual({
      resolved: 'libs/brain-runtime',
      link: true,
    })
  })

  it('exports the memory store subpath used by the Desktop adapter', () => {
    const require = createRequire(join(root, 'package.json'))
    expect(require.resolve('@phosphor/memory-engine/store')).toBe(
      join(root, 'libs/memory-engine/src/store.ts'),
    )
  })

  it('exports every workspace subpath that production source imports', () => {
    // Typecheck resolves through tsconfig paths; esbuild, Vite and Node resolve
    // npm exports. A missing export passes typecheck and breaks the Host build.
    const exported = new Map(
      libraries.map((library) => {
        const manifest = json(join(root, library, 'package.json'))
        return [manifest.name as string, new Set(Object.keys(manifest.exports))]
      }),
    )
    const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], {
      cwd: root,
      encoding: 'utf8',
    })
      .split('\n')
      .filter((file) => /^(apps|libs)\/.+\.(ts|tsx|mts|mjs)$/.test(file))
      .filter((file) => !/\.test\.|__fixtures__|\/e2e\/|\/test\//.test(file))
      .filter((file) => existsSync(join(root, file)))
    const missing = files.flatMap((file) =>
      [
        ...readFileSync(join(root, file), 'utf8').matchAll(
          /['"](@phosphor\/[\w-]+)\/([\w./-]+)['"]/g,
        ),
      ]
        .filter(([, name, subpath]) => exported.get(name!)?.has(`./${subpath}`) === false)
        .map(([, name, subpath]) => `${file}: ${name}/${subpath}`),
    )
    expect(missing).toEqual([])
  })

  // A real esbuild bundle of every workspace export, and below it a real
  // `npm ci`. Both take seconds on a quiet machine and share one host with the
  // other runners, so each carries its own budget.
  it('bundles real workspace subpath exports rather than shipping TypeScript links', async () => {
    // UI exports contain Vite assets and workers, not Node entrypoints. The web
    // production build validates their actual browser graph via build-policy.ts.
    const imports = nodeLibraries.flatMap((library) => {
      const manifest = json(join(root, library, 'package.json'))
      return Object.keys(manifest.exports).map((subpath) => `${manifest.name}/${subpath.slice(2)}`)
    })
    const result = await build({
      absWorkingDir: root,
      stdin: {
        contents: imports
          .map((specifier, i) => `export * as entry${i} from ${JSON.stringify(specifier)}`)
          .join('\n'),
        resolveDir: root,
        loader: 'ts',
      },
      bundle: true,
      platform: 'node',
      format: 'esm',
      write: false,
      metafile: true,
      // Canonical package imports use npm exports. Only the retained legacy
      // spelling inside runtime sources needs a source alias here.
      tsconfigRaw: { compilerOptions: { paths: { '@shared/*': ['./libs/shared/src/*'] } } },
    })
    for (const input of Object.keys(result.metafile.inputs).filter(
      (input) => input !== '<stdin>',
    )) {
      const path = relative(root, realpathSync(resolve(root, input)))
      expect(path.startsWith('..')).toBe(false)
      expect(path).not.toMatch(/apps[\\/]desktop|node_modules[\\/](electron|node-pty)([\\/]|$)/)
    }
    // ws requires its optional native helpers inside try/catch and falls back
    // to plain JS; the Host and Desktop bundles stub exactly these two.
    const wsOptional = new Set(['bufferutil', 'utf-8-validate'])
    for (const output of Object.values(result.metafile.outputs)) {
      expect(
        output.imports.filter(
          (entry) => entry.external && !isBuiltin(entry.path) && !wsOptional.has(entry.path),
        ),
      ).toEqual([])
    }
  }, 30_000)

  it('requires explicit script suppression for scoped production source installs', () => {
    const dir = mkdtempSync(join(tmpdir(), 'phosphor-scoped-install-'))
    try {
      mkdirSync(join(dir, 'libs/runtime'), { recursive: true })
      writeFileSync(
        join(dir, 'package.json'),
        JSON.stringify({
          name: 'scoped-install-fixture',
          private: true,
          workspaces: ['libs/runtime'],
          scripts: {
            postinstall: `node -e "require('fs').writeFileSync('desktop-lifecycle-fired', 'yes')"`,
          },
        }),
      )
      writeFileSync(
        join(dir, 'libs/runtime/package.json'),
        JSON.stringify({ name: '@phosphor/session-runtime', version: '0.0.0' }),
      )
      writeFileSync(
        join(dir, 'package-lock.json'),
        JSON.stringify({
          name: 'scoped-install-fixture',
          lockfileVersion: 3,
          requires: true,
          packages: {
            '': {
              name: 'scoped-install-fixture',
              hasInstallScript: true,
              workspaces: ['libs/runtime'],
            },
            'libs/runtime': { name: '@phosphor/session-runtime', version: '0.0.0' },
            'node_modules/@phosphor/session-runtime': { resolved: 'libs/runtime', link: true },
          },
        }),
      )
      const args = [
        'ci',
        '--workspace',
        '@phosphor/session-runtime',
        '--omit=dev',
        '--offline',
        '--no-audit',
        '--no-fund',
      ]
      const options = { cwd: dir, encoding: 'utf8' as const }
      execFileSync('npm', args, options)
      const sentinel = join(dir, 'desktop-lifecycle-fired')
      expect(existsSync(sentinel)).toBe(true)
      rmSync(sentinel)
      execFileSync('npm', [...args, '--ignore-scripts'], options)
      expect(existsSync(sentinel)).toBe(false)
      expect(realpathSync(join(dir, 'node_modules/@phosphor/session-runtime'))).toBe(
        realpathSync(join(dir, 'libs/runtime')),
      )
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }, 60_000)
})
