import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const mobileTag = /^mobile-v(\d+\.\d+\.\d+)$/
const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/

// Radix 1000 preserves semver order across minor/major bumps (and after retries).
// Fail rather than wrap or exceed Android/Play's 2.1 billion limit.
export function androidVersionCode(version) {
  const parts = versionPattern.exec(version)?.slice(1).map(Number)
  if (!parts || parts[1] >= 1000 || parts[2] >= 1000) throw new Error('Invalid Android version')
  const [major, minor, patch] = parts
  const code = major * 1_000_000 + minor * 1000 + patch
  if (code < 1 || code > 2_100_000_000) throw new Error('Android versionCode out of range')
  return code
}

export function mobileVersion(tags, initial, requested) {
  let previous = ''
  let highest = 0
  for (const tag of tags) {
    const version = mobileTag.exec(tag)?.[1]
    if (!version) continue
    const code = androidVersionCode(version)
    if (code <= highest) continue
    previous = tag
    highest = code
  }
  const baseline = previous ? previous.slice('mobile-v'.length) : initial
  const [major, minor, patch] = baseline.split('.').map(Number)
  const version = requested || `${major}.${minor}.${patch + 1}`
  const code = androidVersionCode(version)
  if (code <= androidVersionCode(baseline)) throw new Error('Mobile version must increase')
  return { previous, version, code }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const tags = execFileSync('git', ['tag', '--list', 'mobile-v*'], { encoding: 'utf8' }).split('\n')
  const { expo } = JSON.parse(readFileSync('apps/mobile/app.json', 'utf8'))
  console.log(JSON.stringify(mobileVersion(tags, expo.version, process.env.INPUT_VERSION)))
}
