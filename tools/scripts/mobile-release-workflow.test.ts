import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { expect, it } from 'vitest'

const read = (path: string) => readFileSync(path, 'utf8')
const workflow = read('.github/workflows/release-mobile.yml')
const action = read('.github/actions/android-build/action.yml')
const ci = read('.github/workflows/ci.yml').split('\n  android:\n')[1]?.split('\n  result:')[0]
const signing = workflow.split('\n  sign:\n')[1]?.split('\n  publish:\n')[0]
const publishing = workflow.split('\n  publish:\n')[1]

it('uses the same committed-tree build in secretless PRs and verified releases', () => {
  expect(ci).toContain("if: needs.changes.outputs.realm == 'true'")
  expect(ci).toContain('runs-on: ubuntu-22.04')
  expect(ci).toContain(':app:assembleRelease')
  expect(ci).toContain('uses: ./.github/actions/android-build')
  expect(ci).not.toMatch(/secrets\.|environment:|contents: write/)
  expect(signing).toContain('uses: ./.github/actions/android-build')
  expect(signing).toContain("read-only-cache: 'true'")
  expect(action).toContain('prepare-android.sh')
  const staging = read('apps/mobile/scripts/prepare-android.sh')
  expect(staging).toContain('git -C "$root" archive HEAD')
  expect(staging).toContain('npm run build:webview')
  expect(staging).toContain('expo prebuild --platform android --clean --no-install')
  expect(staging).not.toContain('apps/web')
})

it('checks CI and scope before using environment secrets; only publishing can write', () => {
  expect(workflow).toContain('branches: [main]')
  expect(workflow).toContain("github.event.workflow_run.event == 'push'")
  expect(workflow).toContain(
    'github.event.workflow_run.head_repository.full_name == github.repository',
  )
  expect(workflow).toContain('cancel-in-progress: false')
  expect(workflow).not.toMatch(/runs-on: .*latest/)
  expect(workflow).toContain("runs[0]?.conclusion !== 'success'")
  expect(workflow).toContain('release-scope.mjs "$previous" mobile')
  expect(signing).toContain("needs.plan.outputs.ship == 'true'")
  expect(signing).toContain('environment: android-release')
  expect(signing).not.toContain('contents: write')
  expect(publishing).toContain('needs: [plan, sign]')
  expect(publishing).toContain('contents: write')
  expect(publishing).not.toContain('secrets.')
  expect(publishing).toContain('sha256sum --check checksums.txt')
  expect(publishing).toContain('gh release edit "$tag" --draft=false --latest=false')
})

const secretNames = [
  'ANDROID_KEYSTORE_BASE64',
  'ANDROID_KEYSTORE_PASSWORD',
  'ANDROID_KEY_ALIAS',
  'ANDROID_KEY_PASSWORD',
]
it.each(secretNames)('fails closed and does not print credentials if %s is absent', (missing) => {
  const env = Object.fromEntries(
    secretNames.map((name) => [name, name === missing ? '' : 'fixture-secret']),
  )
  const result = spawnSync('bash', ['apps/mobile/scripts/sign-android.sh'], {
    env,
    encoding: 'utf8',
  })
  expect(result.status).toBe(1)
  expect(result.stdout).toContain(`Missing Android signing secret ${missing}`)
  expect(result.stdout + result.stderr).not.toContain('fixture-secret')
})

it.each(['V2 Signer:', 'Signer #1'])(
  'verifies the expected SDK certificate format: %s',
  (prefix) => {
    const script = resolve('apps/mobile/scripts/sign-android.sh')
    const dir = mkdtempSync(join(tmpdir(), 'phosphor-sign-'))
    const digest = createHash('sha256').update('release-cert').digest('hex')
    const run = (name: string, text: string) => {
      const path = join(dir, name)
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, `#!/bin/bash\n${text}\n`, { mode: 0o700 })
    }
    try {
      run(
        'bin/keytool',
        `case "$1 $*" in
      *-printcert*) echo 'SHA256: ${digest}' ;;
      *androiddebugkey*) printf debug-cert ;;
      *) printf release-cert ;;
    esac`,
      )
      run('bin/jarsigner', "echo 'jar verified.'")
      run(
        'build-tools/37.0.0/apksigner',
        `echo 'Number of signers: 1'
      echo '${prefix} certificate SHA-256 digest: ${digest}'`,
      )
      run(
        'gradlew',
        `mkdir -p app/build/outputs/{apk,bundle}/release
      echo apk > app/build/outputs/apk/release/app-release.apk
      echo aab > app/build/outputs/bundle/release/app-release.aab`,
      )
      const result = spawnSync('bash', [script], {
        cwd: dir,
        env: {
          ...process.env,
          PATH: `${join(dir, 'bin')}:${process.env.PATH}`,
          RUNNER_TEMP: dir,
          ANDROID_HOME: dir,
          MOBILE_VERSION: '0.1.1',
          ...Object.fromEntries(secretNames.map((name) => [name, 'a2V5'])),
        },
        encoding: 'utf8',
      })
      expect(result.status, result.stdout + result.stderr).toBe(0)
      expect(result.stdout).toContain(`APK certificate SHA-256: ${digest}`)
      expect(readFileSync(join(dir, 'mobile-assets/checksums.txt'), 'utf8')).toContain(
        'Phosphor-0.1.1.apk',
      )
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  },
)
