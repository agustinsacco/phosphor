/** @jest-environment node */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

type AndroidMod = (
  config: unknown,
  mod: [
    string,
    (options: { modRequest: { projectRoot: string; platformProjectRoot: string } }) => unknown,
  ],
) => unknown

jest.mock('expo/config-plugins', () => ({
  withAndroidManifest: (config: unknown) => config,
  withDangerousMod: jest.fn<ReturnType<AndroidMod>, Parameters<AndroidMod>>((config) => config),
  withXcodeProject: (config: unknown) => config,
}))

const { withDangerousMod } = jest.requireMock<{
  withDangerousMod: jest.MockedFunction<AndroidMod>
}>('expo/config-plugins')
const plugin = jest.requireActual<(config: object) => unknown>('../plugins/with-webview-assets.cjs')
const previous = process.env.PHOSPHOR_REALM_DIST
let root: string
let native: string
let destination: string

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'realm-plugin-'))
  native = path.join(root, 'android')
  destination = path.join(native, 'app/src/main/assets/phosphor-realm')
  withDangerousMod.mockClear()
  plugin({})
})
afterEach(() => {
  if (previous === undefined) delete process.env.PHOSPHOR_REALM_DIST
  else process.env.PHOSPHOR_REALM_DIST = previous
  rmSync(root, { recursive: true, force: true })
})

function stage() {
  withDangerousMod.mock.calls[0]![1][1]({
    modRequest: { projectRoot: root, platformProjectRoot: native },
  })
}

function build(folder: string, files: string[]) {
  mkdirSync(folder, { recursive: true })
  process.env.PHOSPHOR_REALM_DIST = folder
  for (const file of files) writeFileSync(path.join(folder, file), 'fixture')
}

it('refuses a nested source before deleting it', () => {
  const source = path.join(destination, 'one/two')
  build(source, ['index.html'])
  expect(stage).toThrow(/outside its native destination/i)
  expect(readFileSync(path.join(source, 'index.html'), 'utf8')).toBe('fixture')
})

it('detects an overlapping source even through a symlinked ancestor', () => {
  mkdirSync(native)
  symlinkSync(native, path.join(root, 'alias'))
  const source = path.join(root, 'alias/app/src/main/assets/phosphor-realm/one/two')
  build(source, ['index.html'])
  expect(stage).toThrow(/outside its native destination/i)
  expect(readFileSync(path.join(source, 'index.html'), 'utf8')).toBe('fixture')
})

it.each([
  [['index.html', 'extra.html'], /unexpected realm document/i],
  [['only.js'], /missing index.html/i],
])('refuses a bundle with unexpected or missing HTML: %j', (files, error) => {
  build(path.join(root, 'build'), files)
  expect(stage).toThrow(error)
})

it('fails the prebuild when the realm is not built, staging nothing', () => {
  delete process.env.PHOSPHOR_REALM_DIST
  expect(stage).toThrow(
    'The WebView realm is not built: run `npm run build:webview` in apps/mobile first',
  )
  expect(() => readFileSync(path.join(destination, 'phosphor-assets.json'))).toThrow(/ENOENT/)
})

it('stages the default realm build in webview/dist', () => {
  delete process.env.PHOSPHOR_REALM_DIST
  const source = path.join(root, 'webview/dist')
  mkdirSync(source, { recursive: true })
  writeFileSync(path.join(source, 'index.html'), 'fixture')
  stage()
  expect(readFileSync(path.join(destination, 'index.html'), 'utf8')).toBe('fixture')
})

it('refuses a symlinked asset', () => {
  const source = path.join(root, 'build')
  build(source, ['index.html'])
  symlinkSync(path.join(source, 'index.html'), path.join(source, 'link.js'))
  expect(stage).toThrow(/invalid realm asset/i)
})

it('writes one strict route and CSP policy alongside the exact packaged asset paths', () => {
  build(path.join(root, 'build'), ['index.html', 'chunk.js'])
  stage()
  const { files, routes, csp } = JSON.parse(
    readFileSync(path.join(destination, 'phosphor-assets.json'), 'utf8'),
  ) as {
    files: string[]
    routes: string
    csp: string
  }
  expect(files).toEqual(['/chunk.js', '/index.html'])
  expect(csp).toContain("connect-src 'none'")
  expect(csp).toContain("frame-src 'none'")
  const admitted = new RegExp(routes)
  for (const route of [
    '/',
    '/index.html',
    '/unavailable',
    '/inbox',
    '/lanes/host',
    '/new/host/create',
  ])
    expect(admitted.test(route)).toBe(true)
  for (const pane of ['chat', 'files', 'changes', 'artifacts', 'subagents'])
    expect(admitted.test(`/lanes/host/lane/${pane}`)).toBe(true)
  for (const page of ['machines', 'routines', 'skills', 'artifacts', 'archive', 'settings']) {
    expect(admitted.test(`/pages/${page}`)).toBe(true)
    expect(admitted.test(`/pages/${page}/host`)).toBe(true)
  }
  for (const route of [
    '/pages/brain',
    '/lanes/host/lane/terminal',
    '/lanes/a%2Fb/lane',
    '/elsewhere',
    '/chunk.js',
  ])
    expect(admitted.test(route)).toBe(false)
})
