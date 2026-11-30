const { AndroidConfig, withAndroidManifest, withAndroidStyles } = require('expo/config-plugins')

// Keep the pre-RN launch surface in sync with the packaged realm's default theme.
const background = '#1e1c18'

module.exports = function withRealmChrome(config) {
  if (config.extra?.phosphor?.shell !== 'web') return config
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
