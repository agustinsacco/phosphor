import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { desktopPlatform, usePlatform } from './Platform'
import { expect, it } from 'vitest'
import {
  COMPACT_PLATFORM,
  DESKTOP_PLATFORM,
  EXPO_PLATFORM,
  EXPO_WIDE_PLATFORM,
  WIDE_BROWSER_PLATFORM,
  type Platform,
} from './Platform'

const differing = (a: Platform, b: Platform): string[] =>
  (Object.keys(a) as (keyof Platform)[]).filter((key) => a[key] !== b[key]).sort()

/* A phone and a wide browser are one client at two widths: the same capabilities,
 * so the same features. Only primitives and shells read the form factor. */
it('the phone and the wide browser differ only in form factor', () => {
  expect(differing(COMPACT_PLATFORM, WIDE_BROWSER_PLATFORM)).toEqual(['formFactor'])
  expect(COMPACT_PLATFORM.formFactor).toBe('compact')
  expect(WIDE_BROWSER_PLATFORM.formFactor).toBe('expanded')
})

/* Every Desktop/browser difference is a declared capability; a new one must be added here. */
it('Desktop and the browser differ only in the capabilities each declares', () => {
  const DESKTOP_PLATFORM = desktopPlatform(true, false)
  expect(differing(DESKTOP_PLATFORM, WIDE_BROWSER_PLATFORM)).toEqual([
    'appInfo',
    'appShortcuts',
    'cancelSignIn',
    'desktopBrainOwner',
    'feedback',
    'fileEditing',
    'hostTrafficLog',
    'installableApp',
    'localBrain',
    'localLanes',
    'localVoice',
    'nativeFiles',
    'nativeImageClipboard',
    'notificationPermission',
    'pageZoom',
    'recoveredDrafts',
    'savedFontPrefs',
    'scriptedArtifacts',
    'splitPanes',
    'writingAssist',
  ])
})

it('does not grant Brain by default', () => {
  expect(DESKTOP_PLATFORM.localBrain).toBe(false)
  expect(COMPACT_PLATFORM.localBrain).toBe(false)
  expect(WIDE_BROWSER_PLATFORM.localBrain).toBe(false)
})

it('does not grant Brain when there is no platform provider', () => {
  const Capability = () => String(usePlatform().localBrain)
  expect(renderToStaticMarkup(createElement(Capability))).toBe('false')
})

it.each([
  [false, false, false],
  [true, false, true],
  [false, true, true],
  [true, true, true],
])('exposes Desktop Brain by enabled (%s) or preview (%s) state', (enabled, preview, visible) => {
  expect(desktopPlatform(enabled, preview).localBrain).toBe(visible)
})

/* The phone app is the phone shell with its native side's capabilities, at both widths. */
it("the Expo app differs from the browser only in what its native side owns or doesn't admit", () => {
  expect(differing(EXPO_PLATFORM, EXPO_WIDE_PLATFORM)).toEqual(['formFactor'])
  expect(differing(COMPACT_PLATFORM, EXPO_PLATFORM)).toEqual([
    'cancelSignIn',
    'deviceSettings',
    'htmlPreview',
    'installableApp',
    'machineSettings',
    'notificationPermission',
    'saveFiles',
    'terminal',
  ])
})

/* The phone app has no share module yet, so it offers no save; every other client keeps files. */
it.each([
  ['DESKTOP_PLATFORM', DESKTOP_PLATFORM, true],
  ['COMPACT_PLATFORM', COMPACT_PLATFORM, true],
  ['WIDE_BROWSER_PLATFORM', WIDE_BROWSER_PLATFORM, true],
  ['EXPO_PLATFORM', EXPO_PLATFORM, false],
  ['EXPO_WIDE_PLATFORM', EXPO_WIDE_PLATFORM, false],
] as const)('%s declares saveFiles', (_, platform, value) => {
  expect(platform.saveFiles).toBe(value)
})

/* Each capability this table names has a value on every platform; a new one is added here. */
it.each([
  ['DESKTOP_PLATFORM', DESKTOP_PLATFORM, [false, true, false, true, true]],
  ['COMPACT_PLATFORM', COMPACT_PLATFORM, [false, false, true, true, true]],
  ['WIDE_BROWSER_PLATFORM', WIDE_BROWSER_PLATFORM, [false, false, true, true, true]],
  ['EXPO_PLATFORM', EXPO_PLATFORM, [true, true, false, false, false]],
  ['EXPO_WIDE_PLATFORM', EXPO_WIDE_PLATFORM, [true, true, false, false, false]],
] as const)(
  '%s declares deviceSettings, cancelSignIn, installableApp, terminal and machineSettings',
  (_, platform, values) => {
    expect([
      platform.deviceSettings,
      platform.cancelSignIn,
      platform.installableApp,
      platform.terminal,
      platform.machineSettings,
    ]).toEqual(values)
    expect(platform.notificationPermission).toBe(
      platform === COMPACT_PLATFORM || platform === WIDE_BROWSER_PLATFORM,
    )
  },
)

/* Model HTML previews on Desktop and in the browser; the phone app shows its source. */
it.each([
  ['DESKTOP_PLATFORM', DESKTOP_PLATFORM, true],
  ['COMPACT_PLATFORM', COMPACT_PLATFORM, true],
  ['WIDE_BROWSER_PLATFORM', WIDE_BROWSER_PLATFORM, true],
  ['EXPO_PLATFORM', EXPO_PLATFORM, false],
  ['EXPO_WIDE_PLATFORM', EXPO_WIDE_PLATFORM, false],
] as const)('%s declares htmlPreview', (_, platform, value) => {
  expect(platform.htmlPreview).toBe(value)
})
