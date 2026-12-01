import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { typecheckProjects } from '../typecheck-coverage.mjs'
import { evaluateBudget } from '../size-budget.mjs'
import { measureSource } from '../size-spans.mjs'

const root = resolve(import.meta.dirname, '../../..')
const read = (path: string) => readFileSync(resolve(root, path), 'utf8')
const workflow = read('.github/workflows/ci.yml')
const testing = read('docs/testing.md')
const pkg = JSON.parse(read('package.json')) as { scripts: Record<string, string> }

// Scope assertions to a job, not matching a command in another job or a comment.
function job(name: string): string {
  const section = workflow.match(
    new RegExp(`^  ${name}:\\n([\\s\\S]*?)(?=^  [\\w-]+:|$(?![\\s\\S]))`, 'm'),
  )
  if (!section?.[1]) throw new Error(`Missing CI job: ${name}`)
  return section[1]
}

// Each mandatory command, in the one job that owns it.
const jobCommands = {
  checks: [
    'npm ci',
    'npm ci --prefix apps/site',
    'npm ci --prefix apps/mobile',
    'npm test --prefix apps/mobile -- --runInBand && npm run bundle --prefix apps/mobile',
    'npm run build:webview --prefix apps/mobile',
    'npm run typecheck',
    'npm run lint',
    'npx prettier --check .',
    'node tools/scripts/size-budget.mjs check',
  ],
  unit: [
    'npm ci',
    'npm ci --prefix apps/site',
    'npm ci --prefix apps/mobile',
    '|',
    'npm test -- --maxWorkers=8',
  ],
}

const documentedCommands = [
  'npm ci',
  'npm ci --prefix apps/site',
  'npm ci --prefix apps/mobile',
  'npm run typecheck',
  'npm run lint',
  'npx prettier --check .',
  'npm test -- --maxWorkers=2',
  'node tools/scripts/size-budget.mjs check',
  'node tools/scripts/typecheck-coverage.mjs',
  'npx vitest run tools/scripts/test/foundation-wiring.test.ts',
  'npx vitest run tools/scripts/validate.test.ts',
  'npm run test:e2e',
  'SKIP_E2E=1 npm run validate',
  'node tools/scripts/test-inventory.mjs collect --out /tmp/inventory-before.json',
  'node tools/scripts/test-inventory.mjs run --out /tmp/execution.json tools/scripts/validate.test.ts',
  'node tools/scripts/test-inventory.mjs compare --before /tmp/inventory-before.json --after /tmp/inventory-after.json --map /tmp/moves.json',
  'node tools/scripts/unit-coverage.mjs --unit /tmp/unit.json --before "$BEFORE_SHA" --after "$FINAL_SHA" tools/scripts/validate.test.ts',
  'node tools/scripts/unit-gate.mjs --input /tmp/gate.json',
  'node tools/scripts/size-budget.mjs check --strict',
]

function documentedShellLines(): string[] {
  return [...testing.matchAll(/```bash\n([\s\S]*?)\n```/g)].flatMap((block) =>
    block[1]!.split('\n').filter(Boolean),
  )
}

describe('foundation CI wiring', () => {
  it.each(Object.entries(jobCommands))(
    'installs before %s and runs each of its mandatory commands exactly once',
    (name, expected) => {
      const section = job(name)
      const commands = [...section.matchAll(/^ {8}run: (.+)$/gm)].map((match) => match[1])
      expect(commands).toEqual(expected)
      expect(section).not.toMatch(/^\s*(?:if|continue-on-error):/m)
      expect(section).not.toMatch(/--passWithNoTests|--if-present|\|\|\s*(?:true|:)|--exclude/)
    },
  )

  it('gives only the unit suite a per-runner temp folder in RAM, cleared each run', () => {
    // The tests' temp-file fsyncs stalled for seconds behind the shared disk's
    // writeback. Desktop e2e keeps disk TMPDIR: gio trash refuses tmpfs.
    const unit = job('unit')
    const dir = '/dev/shm/phosphor-unit-$RUNNER_NAME'
    const setup = unit.indexOf(`echo "TMPDIR=${dir}" >> "$GITHUB_ENV"`)
    expect(setup).toBeGreaterThan(-1)
    expect(unit).toContain(`rm -rf "${dir}"\n          mkdir -m 700 "${dir}"`)
    expect(setup).toBeLessThan(unit.indexOf('run: npm test -- --maxWorkers=8'))
    for (const other of ['e2e', 'checks', 'web-e2e', 'control-schema', 'site'])
      expect(job(other)).not.toContain('/dev/shm')
  })

  it('runs the whole unit suite in one job', () => {
    expect(job('unit')).not.toContain('--shard')
    expect(workflow).not.toContain('tools/scripts/unit-gate.mjs')
  })

  it('builds every app in the job that tests it', () => {
    expect(workflow).not.toMatch(/^ {2}build:$/m)
    expect(job('e2e')).toContain('        run: npm run build\n')
    expect(job('web-e2e')).toContain('run: npm run test:e2e:web')
    expect(read('apps/web/playwright.config.ts')).toContain("globalSetup: './e2e/build.ts'")
    const webSetup = read('apps/web/e2e/build.ts')
    expect(webSetup).toContain("'apps/host/scripts/build.mjs'")
    expect(webSetup).toContain("vite('apps/web', '--config', 'apps/web/vite.config.ts'")
    expect(job('site')).toContain('run: bash tools/scripts/site-image.sh')
    const image = read('apps/control/Dockerfile')
    expect(image).toContain('RUN node apps/control/scripts/build.mjs')
    expect(image).toContain('npm run build --prefix apps/web')
  })

  it('runs one local Supabase stack per machine, from start to stop', () => {
    // Fixed project id and ports on one shared Docker daemon: two stacks at
    // once tear each other down.
    const control = job('control-schema')
    const lock = control.indexOf('flock 9')
    expect(control).toContain('exec 9> /tmp/phosphor-control-supabase.lock')
    expect(lock).toBeGreaterThan(-1)
    const leftovers = control.indexOf('npm run db:stop --silent > /dev/null 2>&1 || true')
    const start = control.indexOf('npm run db:start')
    expect(leftovers).toBeGreaterThan(lock)
    expect(start).toBeGreaterThan(leftovers)
    expect(control.slice(lock, start)).toMatch(/trap '.*npm run db:stop.*' EXIT/)
    // Its fixed ports sit in the ephemeral range: a failed start stops and retries.
    expect(control).toContain('for attempt in 1 2 3; do')
    expect(control).toContain('if npm run db:start --silent > /dev/null; then break; fi')
    for (const suite of ['test:control-db', 'test:auth-stack', 'test:control-stack'])
      expect(control.indexOf(`npm run ${suite}`)).toBeGreaterThan(start)
    expect(control.match(/^ {6}- name: /gm)).toHaveLength(2)
  })

  it("installs from the runners' own npm and Electron caches, never a restored archive", () => {
    // ~/.npm and ~/.cache/electron persist on the self-hosted runners and are
    // shared by them; restoring a 2 GB archive into them wrote ~4 GB per job.
    expect(workflow).not.toContain('cache: npm')
    expect(workflow).not.toContain('cache-dependency-path')
    expect(workflow).not.toContain('actions/cache@')
  })

  it('sizes the Web build heap explicitly rather than from the runner cgroup', () => {
    expect(job('web-e2e')).toContain('NODE_OPTIONS: --max-old-space-size=4096')
  })

  it('warms Electron up before the Desktop suite on Linux', () => {
    expect(read('apps/desktop/playwright.config.ts')).toContain("globalSetup: './e2e/warm-up.ts'")
    const warmUp = read('apps/desktop/e2e/warm-up.ts')
    expect(warmUp).toContain("process.platform !== 'linux'")
    expect(warmUp).toContain('requestAnimationFrame')
  })

  it('maps Desktop e2e windows and limits every macOS leg to @macos', () => {
    const e2e = job('e2e')
    expect(e2e).toContain("PHOSPHOR_E2E_SHOW: ${{ matrix.os == 'linux' && '1' || '0' }}")
    expect(e2e).not.toContain('github.event_name')
    // One Xvfb display per parallel worker: a display has one focused window.
    expect(e2e).toContain('tools/scripts/xvfb-workers.sh 4 npx playwright test')
    expect(read('apps/desktop/playwright.config.ts')).toContain(
      'process.env.DISPLAY = displays[worker % displays.length]',
    )
    expect(e2e).toContain('- { os: linux, shard: 1/1 }')
    expect(e2e).toContain("- { os: macos, shard: 1/1, grep: '@macos' }")
  })

  it('runs the whole macOS suite nightly, off the release path, and reports failures', () => {
    const nightly = read('.github/workflows/macos-nightly.yml')
    expect(nightly).toMatch(/schedule:\n\s+- cron:/)
    expect(nightly).toContain('runs-on: macos-15')
    expect(nightly).not.toContain('self-hosted')
    expect(nightly).toContain('NODE_OPTIONS: --max-old-space-size=4096')
    expect(nightly).toContain(
      'run: npx playwright test --config apps/desktop/playwright.config.ts\n',
    )
    expect(nightly).not.toContain('--grep')
    // Three daily slots, since GitHub drops scheduled runs, and a push check that never takes the Mac.
    expect(nightly.match(/^ {4}- cron: /gm)).toHaveLength(3)
    expect(nightly).toContain("    if: needs.decide.outputs.run == 'true'\n")
    expect(nightly).toContain('on:\n  schedule:')
    expect(nightly).toContain('  push:\n    branches: [main]\n')
    // Every run reports, manual and push ones included.
    const report = nightly.slice(nightly.indexOf('  report:'))
    expect(report).toContain('needs: [decide, e2e]\n    if: always()\n')
    expect(report).toContain('nightly.report(github, context.repo')
    // Releases wait only for CI, never for the nightly run.
    expect(read('.github/workflows/release-continuous.yml')).not.toContain('macOS nightly')
  })

  it('uses the comprehensive runner including its all-file audit, Host, Control and site', () => {
    expect(pkg.scripts.typecheck).toBe('node tools/scripts/typecheck.mjs')
    expect(typecheckProjects).toEqual(
      expect.arrayContaining([
        'apps/host/tsconfig.json',
        'apps/control/tsconfig.json',
        'apps/site/tsconfig.json',
        'tsconfig.tools.json',
        'libs/client-ui/tsconfig.json',
        'libs/host-client/tsconfig.json',
        'libs/host-client/tsconfig.tests.json',
        'apps/web/tsconfig.json',
        'apps/web/tsconfig.tests.json',
        'apps/web/tsconfig.worker.json',
        'apps/web/e2e/tsconfig.json',
      ]),
    )
    const runner = read('tools/scripts/typecheck.mjs')
    expect(runner).toContain('const missing = auditCoverage(root)')
    expect(runner).toContain('if (missing.length)')
    expect(runner).toContain('for (const project of typecheckProjects)')
    // The audit also has an actual-repository unit test. No extra CI audit step.
    expect(read('tools/scripts/test/typecheck-coverage.test.ts')).toContain(
      'expect(auditCoverage(repo)).toEqual([])',
    )
    expect(workflow).not.toMatch(/run: .*typecheck(?::host|:control|:web-e2e|-coverage\.mjs)/)
    expect(read('docs/host.md')).not.toContain('standalone `npm run typecheck:host`')
  })

  it('still rejects one-line growth above a reconciled baseline ceiling', () => {
    const desktop = JSON.parse(read('tools/budgets/desktop.json')) as {
      offenders: Record<string, number>
    }
    // Any production whole-file offender (400-line rule); a paid-down entry may be pruned.
    const [key, ceiling] =
      Object.entries(desktop.offenders).find(
        ([entry]) => /^electron\/.*\.ts::file$/.test(entry) && !entry.includes('.test.'),
      ) ?? []
    if (!key || !ceiling) throw new Error('desktop.json has no production whole-file offender')
    const file = key.slice(0, -'::file'.length)
    const budget = {
      version: 1,
      package: 'desktop',
      offenders: { [key]: ceiling },
      exemptions: [],
      renames: {},
    }
    const spans = (lines: number) => measureSource(file, '// fixture line\n'.repeat(lines))
    expect(evaluateBudget(spans(ceiling), budget).errors).toEqual([])
    expect(evaluateBudget(spans(ceiling + 1), budget).errors).toEqual([
      `Grown offender ${key} (file400): ${ceiling + 1} lines, baseline ${ceiling}`,
    ])
  })

  it('uses hosted runners only for macOS and Android', () => {
    const runsOn = [...workflow.matchAll(/^ {4}runs-on: (.+)$/gm)].map((match) => match[1])
    const linux = '[self-hosted, Linux, X64]'
    expect(runsOn.filter((value) => value === linux)).toHaveLength(7)
    expect(runsOn.filter((value) => value !== linux)).toEqual([
      `\${{ matrix.os == 'macos' && 'macos-15' || fromJSON('["self-hosted","Linux","X64"]') }}`,
      'macos-15',
      'ubuntu-22.04',
    ])
    expect(job('changes')).not.toMatch(/RUNNER_STATUS_TOKEN|mac-runner|steps\.mac/)
    expect(workflow).not.toMatch(/runs-on: self-hosted$/m)
  })

  it('narrows only the app jobs, by the changes job, and always runs the checks', () => {
    for (const [name, output] of [
      ['e2e', 'e2e'],
      ['control-schema', 'control'],
      ['site', 'site'],
    ] as const) {
      expect(job(name)).toContain('    needs: changes\n')
      expect(job(name)).toContain(`    if: needs.changes.outputs.${output} == 'true'\n`)
    }
    // The browser matrix serves the Web suite and the Expo realm's, each behind its own scope.
    const browsers = job('web-e2e')
    expect(browsers).toContain('    needs: changes\n')
    expect(browsers).toContain(
      "    if: needs.changes.outputs.web == 'true' || needs.changes.outputs.realm == 'true'\n",
    )
    expect(browsers).toMatch(
      /if: needs\.changes\.outputs\.web == 'true'\n\s+run: npm run test:e2e:web/,
    )
    expect(browsers).toMatch(
      /if: needs\.changes\.outputs\.realm == 'true'\n[^\n]*\n\s+run: npx playwright test --config playwright\.config\.ts/,
    )
    for (const name of ['checks', 'unit']) expect(job(name)).not.toMatch(/^ {4}(needs|if):/m)
    const changes = job('changes')
    expect(changes).toContain('node tools/scripts/ci-scope.mjs "${{ github.event_name }}"')
    // A failed install runs everything rather than skipping.
    expect(changes).toContain("printf '%s=true\\n' e2e web realm control site")
  })

  it('aggregates every required job and accepts a skip only behind a successful scope', () => {
    const jobs = [...workflow.split('\njobs:\n')[1]!.matchAll(/^ {2}([\w-]+):$/gm)].map(
      (match) => match[1],
    )
    expect(jobs).toEqual([
      'changes',
      'e2e',
      'checks',
      'unit',
      'web-e2e',
      'control-schema',
      'site',
      'host-brain-package',
      'android',
      'result',
    ])
    const result = job('result')
    expect(result).toContain('name: CI result')
    expect(result).toContain('if: always()')
    expect(result).toContain(
      'needs: [changes, e2e, checks, unit, web-e2e, control-schema, site, host-brain-package, android]',
    )
    expect(result).toContain("RESULTS: ${{ join(needs.*.result, ' ') }}")
    expect(result).toContain('[ "$SCOPE" = success ] ||')
    expect(result).toContain('case "$r" in success|skipped) ;; *)')
    expect(result).toContain('exit 1;')
  })
})

describe('living testing contract', () => {
  it.each(documentedCommands)('keeps the runnable command: %s', (command) => {
    expect(documentedShellLines()).toContain(command)
    const script = command.match(/npm run ([\w:-]+)/)?.[1]
    if (script) expect(pkg.scripts[script]).toBeTruthy()
    for (const path of command.match(/tools\/scripts\/[\w/.-]+\.(?:mjs|ts)/g) ?? []) {
      expect(existsSync(resolve(root, path)), path).toBe(true)
    }
  })

  it('documents actual CLI flags rather than a second invented gate interface', () => {
    const inventory = read('tools/scripts/test-inventory.mjs')
    for (const flag of ['--out', '--before', '--after', '--map', '--allow-platform-mismatch']) {
      expect(inventory).toContain(flag)
      expect(testing).toContain(flag)
    }
    const coverage = read('tools/scripts/unit-coverage.mjs')
    for (const flag of ['--unit', '--before', '--after', '--map']) {
      expect(coverage).toContain(flag)
      expect(testing).toContain(flag)
    }
    expect(read('tools/scripts/unit-gate.mjs')).toContain('--input gate.json')
    expect(read('tools/scripts/size-budget.mjs')).toContain('check [--strict]')
    expect(testing).toContain('owner-expanded exact multi-unit `manifest`')
    expect(testing).toContain('Do not run this tool against untrusted PR data in CI.')
    expect(testing).not.toContain('—')
  })

  it('keeps layout, typed helper, frozen suites, budgets and warning staging discoverable', () => {
    expect(testing).toContain('temporary until RL-03')
    expect(testing).toContain('test(<ID>): characterize <behaviour>')
    expect(testing).toContain('test(<ID>): regression <defect>')
    for (const path of [
      'apps/desktop/test/renderer/helpers/fakePhosphor.ts',
      'libs/shared/test/ipc.freeze.test.ts',
      'apps/desktop/test/main/preload.freeze.test.ts',
      'libs/shared/test/host-protocol.freeze.test.ts',
      'libs/shared/test/control-api.freeze.test.ts',
      'tools/scripts/test/status-wire.freeze.test.ts',
    ]) {
      expect(testing).toContain(path)
      expect(existsSync(resolve(root, path)), path).toBe(true)
    }
    for (const phrase of [
      '400-line',
      'functions 80 lines',
      'test files 800 lines',
      'one-way ceilings',
      'no-floating-promises',
      'no-misused-promises',
      'zero-warning CI budget',
      'eslint-suppressions.json',
      'oxlint-suppressions.json',
      'tools/scripts/dead-mocks.mjs',
    ])
      expect(testing).toContain(phrase)
  })

  it('links the contract from agent commands/conventions, development and the system index', () => {
    const claude = read('AGENTS.md')
    const commands = claude.split('## Commands')[1]!.split('## Architecture')[0]!
    const conventions = claude.split('## Conventions')[1]!.split('## Running')[0]!
    expect(commands).toContain('(docs/testing.md)')
    expect(conventions).toContain('(docs/testing.md#layout-and-helpers)')
    const development = read('README.md').split('## Development')[1]!.split('### Nx')[0]!
    expect(development).toContain('(docs/testing.md)')
    expect(development).toContain('npm ci --prefix apps/site')
    expect(read('docs/README.md').split('## The system')[1]!.split('## The surfaces')[0]).toContain(
      '[testing.md](testing.md)',
    )
    for (const text of [commands, development]) {
      expect(text).not.toMatch(/main \+ renderer|tsc for main/)
      expect(text).toContain('Host, Control, tooling')
    }
  })
})
