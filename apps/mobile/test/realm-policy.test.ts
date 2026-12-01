/** @jest-environment node */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

type AndroidMod = (
  config: unknown,
  mod: [string, (options: { modRequest: object }) => unknown],
) => unknown
jest.mock('expo/config-plugins', () => ({
  withDangerousMod: jest.fn<ReturnType<AndroidMod>, Parameters<AndroidMod>>((config) => config),
  withXcodeProject: (config: unknown) => config,
}))

/** The packaged realm document's own policy (its meta tag). */
function realmDocumentPolicy() {
  const html = readFileSync(path.join(__dirname, '../webview/index.html'), 'utf8')
  return /http-equiv="Content-Security-Policy"\s+content="([^"]+)"/.exec(html)?.[1]
}

it("the realm document's CSP is the native loader's, so neither loosens the other", () => {
  const root = mkdtempSync(path.join(tmpdir(), 'realm-policy-'))
  const previous = process.env.PHOSPHOR_REALM_DIST
  try {
    const dist = path.join(root, 'dist')
    mkdirSync(dist)
    writeFileSync(path.join(dist, 'index.html'), '<!doctype html>')
    process.env.PHOSPHOR_REALM_DIST = dist
    const { withDangerousMod } = jest.requireMock<{
      withDangerousMod: jest.MockedFunction<AndroidMod>
    }>('expo/config-plugins')
    jest.requireActual<(config: object) => unknown>('../plugins/with-webview-assets.cjs')({})
    const native = path.join(root, 'android')
    withDangerousMod.mock.calls[0]![1][1]({
      modRequest: { projectRoot: root, platformProjectRoot: native },
    })
    const manifest = path.join(native, 'app/src/main/assets/phosphor-realm/phosphor-assets.json')
    const { csp } = JSON.parse(readFileSync(manifest, 'utf8')) as { csp: string }
    expect(realmDocumentPolicy()).toBe(csp)
    expect(csp).toContain("connect-src 'none'")
  } finally {
    if (previous === undefined) delete process.env.PHOSPHOR_REALM_DIST
    else process.env.PHOSPHOR_REALM_DIST = previous
    rmSync(root, { recursive: true, force: true })
  }
})
