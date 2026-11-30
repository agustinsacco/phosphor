const fs = require('node:fs')
const { join } = require('node:path')
const {
  AndroidConfig,
  withAndroidManifest,
  withAndroidStyles,
  withInfoPlist,
  withDangerousMod,
} = require('expo/config-plugins')

// Keep the pre-RN launch surface in sync with the packaged realm's default theme.
const background = '#1e1c18'

module.exports = function withRealmChrome(config) {
  if (config.extra?.phosphor?.shell !== 'web') return config
  config = withIosLaunchColor(config)
  config = withAndroidStyles(config, (mod) => {
    const styles = mod.modResults.resources.style ?? []
    for (const style of styles.filter(
      (entry) => entry.$.name === 'AppTheme' || entry.$.name === 'Theme.App.SplashScreen',
    )) {
      const names = {
        'android:windowBackground': background,
        'android:windowLightStatusBar': 'false',
        'android:windowLightNavigationBar': 'false',
        ...(style.$.name === 'Theme.App.SplashScreen' && {
          'android:windowSplashScreenBackground': background,
        }),
      }
      style.item ??= []
      for (const [name, value] of Object.entries(names)) {
        const previous = style.item.find((item) => item.$.name === name)
        if (previous) previous._ = value
        else style.item.push({ $: { name }, _: value })
      }
    }
    return mod
  })
  return withAndroidManifest(config, (mod) => {
    // Let RN and the attached WebView receive font/density changes without an Activity restart.
    const main = AndroidConfig.Manifest.getMainActivityOrThrow(mod.modResults)
    const changes = new Set((main.$['android:configChanges'] ?? '').split('|').filter(Boolean))
    main.$['android:configChanges'] = [...changes, 'fontScale', 'density']
      .filter((value, i, all) => all.indexOf(value) === i)
      .join('|')
    return mod
  })
}

function withIosLaunchColor(config) {
  const hex = background.slice(1)
  config = withInfoPlist(config, (mod) => {
    // Expo System UI starts the root from opaque ARGB before JavaScript runs.
    mod.modResults.RCTRootViewBackgroundColor = Number.parseInt(`ff${hex}`, 16)
    return mod
  })
  const [red, green, blue] = hex.match(/../g).map((part) => Number.parseInt(part, 16) / 255)
  const fill = `<color key="backgroundColor" red="${red}" green="${green}" blue="${blue}" alpha="1" colorSpace="custom" customColorSpace="sRGB"/>`
  return withDangerousMod(config, [
    'ios',
    (mod) => {
      const { platformProjectRoot, projectName } = mod.modRequest
      const file = join(platformProjectRoot, projectName, 'SplashScreen.storyboard')
      const source = fs.readFileSync(file, 'utf8')
      const value = source.replace(
        /<color key="backgroundColor" systemColor="systemBackgroundColor"\s*\/>/,
        fill,
      )
      if (value === source && !source.includes(fill))
        throw new Error('Unrecognized realm launch storyboard background')
      if (value !== source) fs.writeFileSync(file, value)
      return mod
    },
  ])
}
