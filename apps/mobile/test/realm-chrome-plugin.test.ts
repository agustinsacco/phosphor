/** @jest-environment node */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

type InfoMod = { modResults: Record<string, unknown> }
type NativeMod = { modRequest: { platformProjectRoot: string; projectName: string } }
const mockStyles = jest.fn((config: unknown) => config)
const mockManifest = jest.fn((config: unknown) => config)
const mockInfoPlist = jest.fn((config: unknown, _mod: (input: InfoMod) => InfoMod) => config)
const mockNativeFiles = jest.fn(
  (config: unknown, _mod: [string, (input: NativeMod) => NativeMod]) => config,
)
jest.mock('expo/config-plugins', () => ({
  withAndroidStyles: (config: unknown) => mockStyles(config),
  withAndroidManifest: (config: unknown) => mockManifest(config),
  withInfoPlist: (config: unknown, mod: (input: InfoMod) => InfoMod) => mockInfoPlist(config, mod),
  withDangerousMod: (config: unknown, mod: [string, (input: NativeMod) => NativeMod]) =>
    mockNativeFiles(config, mod),
}))

const plugin = jest.requireActual<(config: object) => object>('../plugins/with-realm-chrome.cjs')

afterEach(() => jest.clearAllMocks())

it('leaves the default native shell unchanged', () => {
  const config = { extra: { phosphor: { shell: 'native' } } }
  expect(plugin(config)).toBe(config)
  for (const mod of [mockStyles, mockManifest, mockNativeFiles, mockInfoPlist])
    expect(mod).not.toHaveBeenCalled()
})

it('matches the iOS launch storyboard and root to the initial dark realm', () => {
  plugin({ extra: { phosphor: { shell: 'web' } } })
  const info = mockInfoPlist.mock.calls[0]![1]({ modResults: {} })
  expect(info.modResults.RCTRootViewBackgroundColor).toBe(0xff1e1c18)
  const [platform, render] = mockNativeFiles.mock.calls[0]![1]
  expect(platform).toBe('ios')
  const root = mkdtempSync(join(tmpdir(), 'realm-launch-'))
  try {
    mkdirSync(join(root, 'Phosphor'))
    const file = join(root, 'Phosphor', 'SplashScreen.storyboard')
    writeFileSync(file, '<color key="backgroundColor" systemColor="systemBackgroundColor"/>')
    const mod = { modRequest: { platformProjectRoot: root, projectName: 'Phosphor' } }
    render(mod)
    const storyboard = readFileSync(file, 'utf8')
    expect(storyboard).toMatch(/key="backgroundColor" red="0\.117647/)
    expect(storyboard).not.toContain('systemBackgroundColor')
    render(mod)
    expect(readFileSync(file, 'utf8')).toBe(storyboard)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
