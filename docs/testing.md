# Testing

This is the living contract for test layout, frozen interfaces and local/CI
guardrails. Tests provide evidence of behaviour; coverage and size reports do not
replace assertions or independent review.

Local-service Desktop specs start the foreground Host fixture (`apps/desktop/e2e/fixtures/local-daemon.ts`), not a user service. `assert-scratch.ts` checks the roots under one short temporary folder. The unpackaged-only hook uses an isolated owner key instead of Desktop's own; no real account enrollment or migration is required for parity tests.

## Install and run

Use Node 22.19+ and local dependency installations in this checkout:

```bash
npm ci
npm ci --prefix apps/site
npm ci --prefix apps/mobile
npm run typecheck
npm run lint
npx prettier --check .
npm test -- --maxWorkers=2
node tools/scripts/size-budget.mjs check
```

Root `npm ci` also installs Desktop, Control and Web through postinstall. The site is
an independent dependency domain, not a root workspace. Both the comprehensive
typecheck and the whole-repository typecheck-coverage unit test require its local
TypeScript and Astro tools. The mobile app (`apps/mobile`) is another one, with its
own lockfile: the comprehensive typecheck compiles its two projects with its own
`tsc`, and `npm test` runs `apps/mobile/src/**/*.test.ts`, which resolve Expo's
`tsconfig` and `@noble/*` from `apps/mobile/node_modules`. Its Jest suites and
platform bundles are separate commands ([apps/mobile/README.md](../apps/mobile/README.md#setup)).
A missing install fails, rather than falling back to
an ancestor's tools or skipping a domain. The unit suite also needs `jq` on PATH:
`site-deploy-policy.test.ts` runs the deploy workflow's own shell, and fails
with "jq is required" without it.

`npm run typecheck` runs the all-file coverage audit, then Desktop main/preload,
renderer, shared client-ui, browser-safe host-client and its Node test project,
remote-api and its test project, Web source, worker, unit tests and browser e2e types, shared,
session-runtime, pi-extensions, Host,
Control, tooling and the site's Astro check. The project list lives in
`tools/scripts/typecheck-coverage.mjs`. The standalone audit is useful when
checking membership without compiling:

```bash
node tools/scripts/typecheck-coverage.mjs
```

The audit includes tracked and untracked candidate `.ts`, `.tsx`, `.mts`, `.cts`
and declaration files. Gitignored generated outputs are not candidates; tracked
declarations have no blanket exemption. Standalone `typecheck:host` and
`typecheck:control` aliases remain available, but CI does not rerun them after the
comprehensive command.

For focused and end-to-end checks:

```bash
npx vitest run tools/scripts/test/foundation-wiring.test.ts
npx vitest run tools/scripts/validate.test.ts
npm run test:e2e
SKIP_E2E=1 npm run validate
npm run check:pr
```

Use `--maxWorkers=2` for broad Vitest runs. Re-run a timeout alone before calling
it a regression. Locally `npm test` uses half the cores (`maxWorkers: '50%'`), because
several lanes often run it at once; CI keeps Vitest's default. `npm run lint` caches
ESLint results by file content in `node_modules/.cache/eslint/`, so a repeat run
only lints changed files. Its rules are per-file and untyped; the typed rules run in oxlint. `npm run validate` runs typecheck, lint, formatting, unit tests,
Desktop/Host/Control/Web builds and Desktop/browser e2e, with a PASS/FAIL summary and log file.
`SKIP_E2E=1` skips only e2e, never builds. `npm run check:pr` is the pre-PR
check: typecheck, lint, formatting, the size ratchet and unit tests, then only the
Desktop, Web and Expo realm (`apps/mobile/webview/e2e`) e2e spec files the branch changes against `origin/main`
(committed, uncommitted or new); `SKIP_E2E=1` skips those too. E2E exercises the Electron app against
the pi stub; packaging builds are not part of unit validation.

E2E windows never appear on your screen, so a background agent running the
suite cannot steal focus. `tools/scripts/e2e.sh` prefers `xvfb-run` (real
windows on a virtual display, full speed) and otherwise leaves windows unmapped
(`hideWindowsForE2E` in `apps/desktop/electron/window-chrome.ts`), about 2-3x
slower because Chromium deprioritizes a window that was never shown.
`PHOSPHOR_E2E_SHOW=1 npm run test:e2e` shows them on your display.

Hidden windows still share your system clipboard. Desktop tests tagged
`@system-clipboard` are excluded locally, including when selected with `-g`:
otherwise a background run can replace a copied screenshot with a test image or
text such as `phosphor_menu_paste_9d3c`. CI runs these cases. To run them locally,
explicitly opt in with `PHOSPHOR_E2E_CLIPBOARD=1 npm run test:e2e`; do not use the
clipboard during that run. Synthetic paste/drop tests need no opt-in and never
write to the system clipboard. We do not save and restore the clipboard: restoring
an old snapshot could overwrite something you copied while the suite was running.

## Remote adapter acceptance

`npx vitest run apps/web libs/host-client libs/remote-api --maxWorkers=2` covers the
PWA entry and the platform-neutral adapter. The latter has a production-graph and
lint boundary check and an in-memory Host smoke with Noble proof verification,
injected crypto and no DOM or `crypto.subtle`. That smoke also runs in the mobile `jest-expo` suite. Both runners use Node, not Hermes.
The full Web suite continues to use the PWA bootstrap and its isolated Host fixture.

## Brain acceptance

[Brain](brain.md) suites use made-up lanes, fake embeddings and fake pi runs, never
private transcripts or paid inference. The SQLite store is real.

```bash
node_modules/.bin/vitest run libs/memory-engine libs/brain-client libs/brain-runtime \
  apps/desktop/electron/brain apps/desktop/electron/ipc/brain-handlers.test.ts
npm run test:e2e -- brain.spec.ts brain-agent.spec.ts
npm run test:e2e:web -- browser.spec.ts -g Brain
```

The Desktop fixture uses five lane sentences:

```text
Rina Okafor owns Harbor ledger.
Harbor ledger is part of Harbor.
Tom Lee took over Harbor ledger from Rina Okafor.
Rina Okafor and Mara Voss reviewed the Harbor invoices.
Rina Okafor and Mara Voss planned the Kestrel rollout.
```

The stub reader answers deterministic stages in a guarded, tool-less `-p` run.
The links stage supplies the parent link. The handover has a sentence from Tom
Lee to Rina Okafor. The last two memories name the same people without stating
a link. This gives the fixture both a sentence to walk and a pair for Brain
Agent to check after the read saves.

The Brain Agent stub calls `waiting`, opens the pair with `suggestion`, then
calls `relate` over the protocol 7 bridge. It cites the two memories for
“works with”. An ordinary lane's credential cannot open the waiting list.
`PHOSPHOR_BRAIN_TEST_EMBEDDINGS` uses word-hash
vectors and enables the stub's bridge traffic only in unpackaged Desktop builds.
The Desktop case also sends a Tell and checks its message in the Brain lane.
The browser case opens the Brain deep link without selecting a Host. It checks
that the page offers a Host picker and that direct Desktop `brain:*` IPC calls
still fail.

### Host Brain acceptance

```bash
npm test -- apps/host/src/commands/run.brain-socket.test.ts \
  apps/host/src/brain-handover apps/host/src/brain/agent
npm run test:e2e:web -- brain.spec.ts
```

- [`run.brain-socket.test.ts`](../apps/host/src/commands/run.brain-socket.test.ts)
  uses the real Host owner socket and a temporary SQLite database, with Desktop
  closed. It reads a synthetic lane, recalls its relationship, restarts the
  Host, recalls again, and undoes the saved read through the approval-gated CLI.
- [`brain.spec.ts`](../apps/web/e2e/brain.spec.ts) runs in Chromium and WebKit
  against synthetic Hosts. It checks that matching IDs do not share data,
  disconnect and revocation do not fall back to another Host, and the lane menu
  queues only on the selected Host. The web suite builds the app before it runs.
- For the archive smoke test and the separate signed release gate, see
  [Host Brain packaging](host-brain-packaging.md). A synthetic test does not
  qualify live handover, the real embedding model, or production Send and Tell.

## Layout and helpers

Tests currently live beside their subjects as `*.test.ts` or `*.test.tsx` across
Desktop, Host, Web and libraries (including the extracted UI in `libs/client-ui/src`). This is temporary until RL-03 moves them to `test/`
folders. Foundation tools and freeze suites already use `tools/scripts/test/`,
`apps/desktop/test/` and `libs/shared/test/`; the legacy
`tools/scripts/__tests__/` directory also remains. Do not mechanically relocate
tests as part of a behaviour change. Fixtures use sibling `__fixtures__/`
folders. DOM suites opt in with `// @vitest-environment jsdom`; prefer pure logic
and source-named tests over component tests when possible.

Renderer tests use the typed helper
`apps/desktop/test/renderer/helpers/fakePhosphor.ts`, not partial objects cast to
`PhosphorApi`. `createFakePhosphor(handlers, options)` returns `api`, typed
`events` and `dispose()`. Handlers are channel-specific and unconfigured invokes
reject. `installFakePhosphor(fake)` returns a restore function; restore and
`dispose()` in `afterEach`, restoring nested installations in reverse order.
The helper stays test-only outside the shipping browser graph and changes no globals until explicitly installed. Event emitters model
keyed subscriptions and unsubscribe behaviour without Electron.

Desktop e2e fixtures that patch the main process after the first window use
`evaluateMainIdempotent` (`apps/desktop/e2e/fixtures/main-evaluate.ts`). V8's
inspector holds an `app.evaluate` result promise weakly, so a call that lands in
a long, allocating main-process task fails with "Resulting promise was garbage
collected" while the app keeps running. The helper sends the call again until it
lands between tasks, so it takes only functions that are safe to run twice.

## Characterization and freeze rules

A unit that specifies characterization starts with a test-only
`test(<ID>): characterize <behaviour>` commit. Run it through the original public
entry on unchanged source and pin observable results, errors, ordering and
timing where relevant. Once committed, its added lines are frozen: do not edit
or delete them; append new cases instead. Fix, security and performance units
then add a test-only `test(<ID>): regression <defect>` commit that fails by
assertion on the current source, before implementation. Tooling and docs units
do not invent characterization when none is specified. Implementation commits
use `<type>(<ID>): <imperative summary>`; do not squash away evidence before the
unit gate runs.

The interface freeze suites have literal reviewed baselines, not auto-updated
snapshots:

- FD-09: `libs/shared/test/ipc.freeze.test.ts` pins IPC channels and scopes;
  `apps/desktop/test/main/preload.freeze.test.ts` exercises the original preload
  exposure, forwarding and subscription cleanup.
- FD-10: `libs/shared/test/host-protocol.freeze.test.ts` and
  `libs/shared/test/control-api.freeze.test.ts` pin protocol shapes,
  discriminants, routes and parser acceptance/rejection. These are shape
  evidence, not substitutes for authorization conformance tests.
- FD-11: `tools/scripts/test/status-wire.freeze.test.ts` pins lowercase status
  keys, structured widgets and the async payload prefix across producers and
  consumers, including external Claude compatibility.

A wire change needs explicit review of the contract and its baseline, not a
snapshot update flag. Frozen characterization remains unchanged during its unit.

## Inventory, coverage and unit acceptance

These tools run in a trusted per-unit pipeline with owner-supplied inputs, not
from arbitrary PR manifests in GitHub CI. Keep evidence outside the checkout and
retain immutable pre-squash refs. The paths below are example evidence inputs;
provide the real owner-approved unit, move map and gate JSON before invoking.

```bash
node tools/scripts/test-inventory.mjs collect --out /tmp/inventory-before.json
node tools/scripts/test-inventory.mjs run --out /tmp/execution.json tools/scripts/validate.test.ts
node tools/scripts/test-inventory.mjs compare --before /tmp/inventory-before.json --after /tmp/inventory-after.json --map /tmp/moves.json
node tools/scripts/unit-coverage.mjs --unit /tmp/unit.json --before "$BEFORE_SHA" --after "$FINAL_SHA" tools/scripts/validate.test.ts
node tools/scripts/unit-gate.mjs --input /tmp/gate.json
```

`test-inventory` accepts optional explicit test files for `collect` and `run`,
plus `--map moves.json`. Compare like kinds: collection counts are not execution
counts. Identities use owning project, canonical old path, full name and occurrence
ordinal, not Vitest task IDs. Execution retains skipped and todo cases;
collection does not include all of them. Comparison requires matching OS and
Node major unless `--allow-platform-mismatch` is explicitly approved. A
relocation map is `{ "version": 1, "moves": [{ "from": "old/path.test.ts", "to": "new/path.test.ts" }] }`.

`unit-coverage` accepts optional `--map moves.json` and requires the same explicit
passing tests at both refs. Use characterization as the before ref, otherwise
the last regression commit with red tests omitted, otherwise the unit base.
It measures aggregate statements across all tracked owned JS/TS sources,
including unimported helpers; tests and declarations are excluded. It reports
covered/total and denominator change and refuses coverage decreases, lost scope,
failed tests and missing reports. There is no global percentage target.

`unit-gate --input` takes the `GateOptions` JSON documented in
`tools/scripts/unit-gate.mjs`: `root`, immutable `baseSha`/`finalSha`, optional
`characterizationSha`, `unit`, an owner-expanded exact multi-unit `manifest`,
an unused `evidencePath`, and coverage with its before/after refs when owned
executable source exists on both sides. Dependency acceptance is owner-supplied,
not self-approval. Explicit owner approval, a map and one exact-content move
commit are required for relocation. The gate verifies ownership, commit order,
frozen characterization, assertion-red regressions, test execution and coverage,
then exclusively creates JSON evidence. Retain it before squashing; inventory
comparison is separate evidence in the per-unit pipeline.
Do not run this tool against untrusted PR data in CI.

## Dry-run relocation planner

`node tools/scripts/relocate-tests.mjs --plan` only emits a hashed JSON plan;
`--apply` and `--verify` are refused. Existing colocated tests are not moved.
The mapping table in `tools/scripts/relocation/map.mjs` covers Desktop, Host,
Control, Web, shared UI, host-client and the other libraries. `@/` resolves to
`libs/client-ui/src`, not Desktop's native bootstrap. The shipping replay fixture
is planned for `libs/client-ui/src/dev/fixtures`, with its shipping consumer
reported for review rather than silently rewritten. Existing `test/` trees,
e2e, site and Supabase paths retain their boundaries. Run inventory and inspect
collisions, importer edits, budget renames and report-only paths before any
separately approved relocation.

## Size budgets and lint ratchets

```bash
node tools/scripts/size-budget.mjs check
node tools/scripts/size-budget.mjs check --strict
```

`tools/budgets/*.json` covers twelve packages. Production files have a 400-line
budget, functions 80 lines, test files 800 lines. Suite registration callbacks
are not ordinary functions. Exemptions are limited to declaration and
generated-file entries with an exact file/rule, rationale and owner; long e2e
callbacks are baselined offenders, not exemptions. Existing offenders are one-way ceilings: new or grown
spans fail, shrinking/removal is allowed, and checks never rewrite baselines.
Renames need explicit mappings. The UI extraction transfers Desktop renderer
ceilings and its icon-declaration exemption to `client-ui`; `web` and
`host-client` have separate budgets. `remote-api-moves.json` records the Web adapter
ceilings transferred to `remote-api`; the size check refuses duplicated or increased allowances. Integration allowances for existing PWA
debt are measured from commit `9dfff24b`, never from new integration code. `--strict` also fails remaining baseline debt;
it is not CI's default while that debt exists.

`npm run lint` runs ESLint, then oxlint's type-aware pass (`.oxlintrc.json`,
backed by tsgolint, the TypeScript 7 checker), then the dead-mock check. ESLint
is syntax-only: it never builds a TypeScript program.

`no-floating-promises` and `no-misused-promises` are oxlint errors in every
file a TS project owns: Desktop main/preload, every library, Host, Control and
the Web app. Each file is typed by its own nearest tsconfig, so a file outside a
project reports a tsconfig error rather than passing. Desktop renderer, e2e and
tooling stay outside that pass. `tools/scripts/test/lint-policy.test.ts` pins both
lists against the real config. Renderer raw-`piCommand`, `rules-of-hooks`,
native-confirm, prompt and Host boundary rules are ESLint errors. The RPC wrapper
and test doubles have narrow exemptions.

Violations that predate a rule are recorded in `eslint-suppressions.json` and,
for the promise rules, `oxlint-suppressions.json`. Both linters fail on a new
violation and also on a recorded one that no longer occurs, so the records only
shrink: after fixing one, run `npx eslint . --prune-suppressions` or
`npx oxlint --type-aware --prune-suppressions .` and commit the smaller file.
Never add to either with `--suppress-rule`/`--suppress-all` to land a change.
Only `exhaustive-deps` stays a warning: an inventory for owners, not a
zero-warning CI budget. Do not disable rules or weaken types to pass a unit.

`npm run lint` also runs `tools/scripts/dead-mocks.mjs`. It fails when a test
`vi.mock`s a workspace module that nothing the test loads imports: such a mock
passes silently while the code under test uses the real module. Mock the module
the code imports now, or delete the mock.

## CI boundary

Linux CI uses the project's three `[self-hosted, Linux, X64]` runners. The
macOS e2e leg and the full nightly suite run only on GitHub-hosted `macos-15`.
Each job installs what it needs and runs each mandatory command exactly once:

- `changes`: on a pull request, which app jobs (`e2e`, `web-e2e` for Web or the
  Expo realm, `android`, `control-schema`, `site`) the PR affects, from the
  Nx graph. See the [project-to-job and release audit](nx-cache.md#what-ci-selects).
  Main pushes, workflow edits and any doubt run them all.
- `checks`: root, site and mobile installs, the mobile Jest suites and both Expo
  platform bundles (`npm test --prefix apps/mobile -- --runInBand && npm run bundle --prefix apps/mobile`),
  the packaged WebView realm build (`npm run build:webview --prefix apps/mobile`),
  comprehensive typecheck (including the all-file audit and both mobile projects),
  `npm run lint` (ESLint, typed oxlint, dead mocks), `npx prettier --check .`,
  then the size ratchet.
- `unit`: `npm test -- --maxWorkers=8` (the Linux runners share one 32-core
  machine; one worker per core starved the jobs beside it), with the site installed too for the coverage audit's own
  test and the mobile app installed for `apps/mobile/src` tests. Its `TMPDIR` is a per-runner folder in `/dev/shm`, cleared at the start of each run: on the shared drive a small `fsync` waited seconds behind other
  jobs' writeback and timed tests out. Desktop e2e keeps a disk `TMPDIR`,
  because `gio trash` refuses tmpfs.
- `web-e2e`: the browser acceptance suite, one leg per engine (Chromium,
  WebKit), each installing only its own browser. When the phone app is affected the
  same legs also run the Expo realm's suite (`apps/mobile/webview/playwright.config.ts`), which
  covers only the bridge seams: the wire, Back, recovery and the no-network policy; the
  compact UI itself is tested here. Like Desktop it retries a
  failed test once on CI and reports it as flaky. It sets Node's heap to 4 GB:
  Node otherwise sizes it from the runner's cgroup memory limit, and the Web
  build in its global setup outgrew the result.
- `e2e`: the Desktop suite, one Linux leg under xvfb. macOS runs only the tests
  tagged `@macos` (native quit, undo, context menus, Meta shortcuts, the system
  clipboard and the login shell), on PRs and main alike. A test whose macOS
  behaviour differs from Linux beyond the modifier key carries the tag. The
  whole suite runs on macOS nightly (`macos-nightly.yml`), off the release
  path: a failed or cancelled run opens an issue labelled `macos-nightly` (or
  comments on the open one) and the next green run closes it. GitHub drops
  scheduled runs, so the suite has three daily slots (07:00, 09:00, 11:00 UTC)
  and runs in the first that fires. Every main push checks, without starting
  the suite, that it finished in the last 30 hours, and opens the issue when it
  has not. The decisions are in `tools/scripts/macos-nightly.mjs`. Linux runs
  four tests at a time: each has its own userData, pi agent dir, ports, Xvfb display
  (`tools/scripts/xvfb-workers.sh`; one display has one focused window) and Host
  build (the remote fixture builds the Host into a per-worker temp folder, never
  the shared `apps/host/dist`). Its `@system-clipboard` tests share the
  display's one clipboard, so they run afterwards, one at a time. Linux sets `PHOSPHOR_E2E_SHOW=1`:
  windows that are never mapped barely render there, which made the suite several
  times slower. macOS keeps windows hidden, and its clipboard tests use the
  hosted runner's clipboard. On Linux the suite's global setup
  (`apps/desktop/e2e/warm-up.ts`) first launches Electron until one launch paints
  a frame: on a fresh runner the first launch never does, so the first test of
  every run used to time out a click and pass on retry.
- `control-schema` and `site`: the local Supabase stack and the site image.
  The stack's project id and ports are fixed and the Linux runners share one
  Docker daemon, so `control-schema` runs it in one step under a machine-wide
  `flock` (`/tmp/phosphor-control-supabase.lock`), held from start to stop. A
  stack a cancelled job left behind is stopped first. The stack's fixed ports
  sit in Linux's ephemeral range, where another job's outgoing socket can hold
  one briefly, so a failed start is stopped and retried, up to three tries.

Desktop builds in `e2e`, Web and Host in the browser suite's setup, and Web
and Control in the site image. `android` runs on hosted Linux, packages the
WebView realm from the committed tree, then prebuilds and assembles an arm64
release APK with Expo's debug key, without secrets or an `apps/web` install.

A Linux runner needs `xvfb`, Docker (with the runner user in the `docker`
group) and the browsers' system libraries, installed once with
`sudo npx playwright install-deps chromium webkit`. Jobs install only the
browsers themselves, without sudo.

Self-hosted jobs do not restore cache archives (`setup-node`'s `cache: npm` or
`actions/cache`). `~/.npm`, `~/.cache/electron` and the Playwright browsers
persist on each machine and are shared by its runners, and `npm ci` installs
from them. Restoring the 2 GB npm archive into them wrote about 4 GB per job
to a disk whose writeback was already stalling the suites.

The repository is public, so a fork's pull request runs on these machines once
a maintainer approves it. Approve outside contributors' runs only after reading
the diff.

The audit's own tests also run in `npm test`; there is no redundant standalone
audit step. On a pull request the app jobs run only when the PR affects their
app ([nx-cache.md](nx-cache.md#what-ci-selects)); main runs every job. Inventory artifacts,
coverage comparisons and unit-gate evidence belong to the trusted per-unit
pipeline, not CI's untrusted PR input.

The final `CI result` job always aggregates every required job: `e2e`,
`checks`, `unit`, `web-e2e`, `control-schema`, `site`, `host-brain-package` and
`android`. Jobs must succeed or be legitimately skipped by successful scope.
`tools/scripts/test/foundation-wiring.test.ts` guards these steps and the
documented commands against accidental removal.
