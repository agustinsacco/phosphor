/**
 * @jest-environment node
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import app from '../app.json'
import eas from '../eas.json'

const asset = (path: string) => join(__dirname, '..', path)
/** Width and height from a PNG's IHDR chunk. */
const pngSize = (path: string) => {
  const bytes = readFileSync(asset(path))
  return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)]
}

describe('app.json', () => {
  it('targets iOS and Android under one identifier and the router scheme', () => {
    expect(app.expo.platforms).toEqual(['ios', 'android'])
    expect(app.expo.ios.bundleIdentifier).toBe('works.phosphor.mobile')
    expect(app.expo.android.package).toBe('works.phosphor.mobile')
    expect(app.expo.scheme).toBe('phosphor')
    expect(app.expo.plugins).toContain('expo-router')
  })

  it('configures the native account and device features conservatively', () => {
    const plugins = new Map(
      app.expo.plugins.map((entry) =>
        typeof entry === 'string' ? [entry, {}] : [entry[0] as string, entry[1] as object],
      ),
    )
    // Secure-store entries stay out of Android backups (Keystore keys do not restore).
    expect(plugins.get('expo-secure-store')).toMatchObject({ configureAndroidBackup: true })
    expect(plugins.get('expo-local-authentication')).toHaveProperty('faceIDPermission')
    // No ActivityKit push and no background remote notifications until a relay exists.
    expect(plugins.get('expo-widgets')).toMatchObject({ enablePushNotifications: false })
    expect(plugins.get('expo-notifications')).toMatchObject({
      enableBackgroundRemoteNotifications: false,
    })
    const { phosphor } = app.expo.extra
    expect(phosphor.supabase.key).toMatch(/^sb_publishable_/)
    expect(phosphor.nativePush).toBe(false)
  })

  it('ships the Phosphor mark as the launcher icon, adaptive and themed on Android', () => {
    const { icon, android } = app.expo as typeof app.expo & {
      icon?: string
      android: { adaptiveIcon?: Record<string, string> }
    }
    const adaptive = android.adaptiveIcon ?? {}
    for (const path of [icon, adaptive.foregroundImage, adaptive.monochromeImage]) {
      expect(path && existsSync(asset(path))).toBe(true)
      expect(pngSize(path!)).toEqual([1024, 1024])
    }
    // The tile colour of apps/desktop/build/icon.svg, so the mask fills with the mark's own ground.
    const tile = /<rect[^>]*fill="(#[0-9a-f]{6})"/.exec(
      readFileSync(join(__dirname, '../../desktop/build/icon.svg'), 'utf8'),
    )?.[1]
    expect(adaptive.backgroundColor).toBe(tile)
  })

  it('has no shell switch: the WebView realm is the only shell', () => {
    expect(app.expo.extra.phosphor).not.toHaveProperty('shell')
  })
})

describe('eas.json', () => {
  it('builds internal development and preview apps only: no store release or submit', () => {
    expect(Object.keys(eas.build).sort()).toEqual([
      'development',
      'development-simulator',
      'preview',
    ])
    for (const profile of Object.values(eas.build) as {
      distribution?: string
      extends?: string
    }[]) {
      expect(profile.distribution ?? (profile.extends && 'inherited')).toMatch(/internal|inherited/)
    }
    expect(eas.build.development.developmentClient).toBe(true)
    expect(eas).not.toHaveProperty('submit')
  })
})
