const { withAppBuildGradle } = require('expo/config-plugins')

// Read secrets in Gradle, never interpolate them into Expo config or generated files.
const environment = `def releaseStoreFile = System.getenv('ANDROID_KEYSTORE_PATH')
def releaseStorePassword = System.getenv('ANDROID_KEYSTORE_PASSWORD')
def releaseKeyAlias = System.getenv('ANDROID_KEY_ALIAS')
def releaseKeyPassword = System.getenv('ANDROID_KEY_PASSWORD')
def releaseSigning = [releaseStoreFile, releaseStorePassword, releaseKeyAlias, releaseKeyPassword]
if (releaseSigning.any { it } && !releaseSigning.every { it }) {
    throw new GradleException('Incomplete Android release signing configuration')
}
def hasReleaseSigning = releaseSigning.every { it }
`

const configs = /^(    signingConfigs \{)$/m
const release =
  /^(        release \{\r?\n(?:[ \t]*\/\/[^\n]*\n)*[ \t]*signingConfig )signingConfigs\.debug$/m
const android = /^(android \{)$/m

function withReleaseSigning(text) {
  if (!android.test(text) || !configs.test(text) || !release.test(text)) {
    throw new Error('Expo app Gradle template changed; cannot configure Android release signing')
  }
  return text
    .replace(android, `${environment}\n$1`)
    .replace(
      configs,
      `$1
        if (hasReleaseSigning) {
            release {
                storeFile file(releaseStoreFile)
                storePassword releaseStorePassword
                keyAlias releaseKeyAlias
                keyPassword releaseKeyPassword
            }
        }`,
    )
    .replace(release, '$1(hasReleaseSigning ? signingConfigs.release : signingConfigs.debug)')
}

module.exports = (config) =>
  withAppBuildGradle(config, (mod) => {
    if (mod.modResults.language !== 'groovy') throw new Error('Expected Expo app Gradle in Groovy')
    mod.modResults.contents = withReleaseSigning(mod.modResults.contents)
    return mod
  })
module.exports.withReleaseSigning = withReleaseSigning
