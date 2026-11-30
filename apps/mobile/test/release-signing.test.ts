/** @jest-environment node */
const { withReleaseSigning } = jest.requireActual<{
  withReleaseSigning: (text: string) => string
}>('../plugins/with-release-signing.cjs')

const gradle = `android {
    signingConfigs {
        debug { }
    }
    buildTypes {
        debug {
            signingConfig signingConfigs.debug
        }
        release {
            // Expo template comment
            signingConfig signingConfigs.debug
        }
    }
}`

it('adds a release config with runtime environment lookups and keeps the debug build type', () => {
  const result = withReleaseSigning(gradle)
  for (const name of ['KEYSTORE_PATH', 'KEYSTORE_PASSWORD', 'KEY_ALIAS', 'KEY_PASSWORD']) {
    expect(result).toContain(`System.getenv('ANDROID_${name}')`)
  }
  expect(result).toContain('debug {\n            signingConfig signingConfigs.debug')
  expect(result).toContain('signingConfigs.release : signingConfigs.debug')
  expect(result).toContain('throw new GradleException')
  expect(result).toContain('release {\n                storeFile')
})

it('fails if the generated Expo anchors no longer identify the debug-signed release', () => {
  expect(() => withReleaseSigning(gradle.replace('signingConfigs {', 'other {'))).toThrow()
  expect(() => withReleaseSigning(gradle.replace('release {', 'other {'))).toThrow()
  expect(() => withReleaseSigning(withReleaseSigning(gradle))).toThrow()
})
