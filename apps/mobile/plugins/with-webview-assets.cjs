const fs = require('node:fs')
const path = require('node:path')
const { IOSConfig, withDangerousMod, withXcodeProject } = require('expo/config-plugins')

const folder = 'phosphor-realm'
const manifest = 'phosphor-assets.json'

// Native loaders share the same packaged route grammar and default-deny policy.
// Match navigation/location.ts, excluding Brain and Terminal (not admitted in Expo v1).
const id = '[A-Za-z0-9_-]{1,256}'
const routes =
  `^(?:/|/index\\.html|/unavailable|/(lanes|new|inbox)(/${id})?` +
  `|/new/${id}/${id}|/lanes/${id}/${id}(/(chat|files|changes|artifacts|subagents))?` +
  `|/pages/(machines|routines|skills|artifacts|archive|settings)(/${id})?)$`
const csp =
  "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
  "img-src 'self' blob: data:; media-src 'self' blob:; font-src 'self'; connect-src 'none'; " +
  "base-uri 'none'; form-action 'none'; frame-src 'none'; worker-src 'none'"

function canonical(file) {
  try {
    return fs.realpathSync(file)
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    return path.join(canonical(path.dirname(file)), path.basename(file))
  }
}

function contains(parent, child) {
  const relative = path.relative(parent, child)
  return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)
}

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
  const actualSource = canonical(source)
  const actualDestination = canonical(destination)
  if (contains(actualSource, actualDestination) || contains(actualDestination, actualSource)) {
    throw new Error('Realm build must be outside its native destination')
  }
  // The realm is the app's only shell: a build without it would show only "unavailable".
  if (!explicit && !fs.existsSync(source))
    throw new Error(
      'The WebView realm is not built: run `npm run build:webview` in apps/mobile first',
    )
  const files = collect(source).sort()
  if (!files.includes('index.html')) throw new Error('Realm build is missing index.html')
  fs.rmSync(destination, { recursive: true, force: true })
  fs.mkdirSync(destination, { recursive: true })
  for (const file of files) {
    const output = path.join(destination, file)
    fs.mkdirSync(path.dirname(output), { recursive: true })
    fs.copyFileSync(path.join(source, file), output)
  }
  fs.writeFileSync(
    path.join(destination, manifest),
    JSON.stringify({ files: files.map((file) => `/${file}`), routes, csp }),
  )
}

module.exports = function withWebViewAssets(config) {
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
