const fs = require('node:fs')
const path = require('node:path')
const {
  AndroidConfig,
  IOSConfig,
  withAndroidManifest,
  withDangerousMod,
  withXcodeProject,
} = require('expo/config-plugins')

const folder = 'phosphor-realm'
const manifest = 'phosphor-assets.json'

function collect(source, relative = '') {
  return fs.readdirSync(path.join(source, relative), { withFileTypes: true }).flatMap((entry) => {
    if (!/^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(entry.name))
      throw new Error(`Invalid realm asset: ${entry.name}`)
    const file = path.posix.join(relative, entry.name)
    if (entry.isDirectory()) return collect(source, file)
    if (!entry.isFile() || file === manifest) throw new Error(`Invalid realm asset: ${file}`)
    if (/\.html?$/i.test(file) && file !== 'index.html')
      throw new Error(`Unexpected realm document: ${file}`)
    return [file]
  })
}

function stage(projectRoot, destination) {
  const explicit = process.env.PHOSPHOR_REALM_DIST
  const source = path.resolve(projectRoot, explicit || 'webview/dist')
  const relative = path.relative(source, destination)
  if (relative === '' || (!relative.startsWith('../') && !path.isAbsolute(relative))) {
    throw new Error('Realm build must be outside its native destination')
  }
  const files = !explicit && !fs.existsSync(source) ? [] : collect(source).sort()
  if ((explicit || files.length) && !files.includes('index.html'))
    throw new Error('Realm build is missing index.html')
  fs.rmSync(destination, { recursive: true, force: true })
  fs.mkdirSync(destination, { recursive: true })
  for (const file of files) {
    const output = path.join(destination, file)
    fs.mkdirSync(path.dirname(output), { recursive: true })
    fs.copyFileSync(path.join(source, file), output)
  }
  fs.writeFileSync(
    path.join(destination, manifest),
    JSON.stringify(files.map((file) => `/${file}`)),
  )
}

module.exports = function withWebViewAssets(config) {
  config = withAndroidManifest(config, (mod) => {
    const activity = AndroidConfig.Manifest.getMainActivityOrThrow(mod.modResults)
    activity.$['android:windowSoftInputMode'] = 'adjustResize'
    return mod
  })
  config = withDangerousMod(config, [
    'android',
    (mod) => {
      const { projectRoot, platformProjectRoot } = mod.modRequest
      stage(projectRoot, path.join(platformProjectRoot, 'app/src/main/assets', folder))
      return mod
    },
  ])
  return withXcodeProject(config, (mod) => {
    const { projectRoot, platformProjectRoot, projectName } = mod.modRequest
    const relative = path.posix.join(projectName, folder)
    stage(projectRoot, path.join(platformProjectRoot, relative))
    const project = mod.modResults
    if (!project.hasFile(relative)) {
      // Folder reference, not a group of individual resources: preserve relative paths.
      project.addResourceFile(relative, {
        target: IOSConfig.XcodeUtils.getApplicationNativeTarget({ project, projectName }).uuid,
      })
      const ref = project.hasFile(relative)
      if (!ref) throw new Error('Unable to add the realm bundle folder to Xcode')
      ref.lastKnownFileType = 'folder'
      delete ref.fileEncoding
      delete ref.explicitFileType
    }
    return mod
  })
}
