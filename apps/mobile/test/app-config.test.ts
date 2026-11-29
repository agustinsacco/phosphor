/**
 * @jest-environment node
 */
import app from '../app.json'
import eas from '../eas.json'

describe('app.json', () => {
  it('targets iOS and Android under one identifier and the router scheme', () => {
    expect(app.expo.platforms).toEqual(['ios', 'android'])
    expect(app.expo.ios.bundleIdentifier).toBe('works.phosphor.mobile')
    expect(app.expo.android.package).toBe('works.phosphor.mobile')
    expect(app.expo.scheme).toBe('phosphor')
    expect(app.expo.plugins).toContain('expo-router')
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
