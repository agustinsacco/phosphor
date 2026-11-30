# Nx execution and cache policy

All targets are explicitly **uncached**, including lint, typecheck, unit and
unsigned Desktop compilation. `nx:run-commands` defaults to `cache: false`.
On a pull request, affected projects decide which app jobs run; typecheck,
lint, format and unit tests always run. Affected also gates binary releases (see
[Per-app releases and deploys](#per-app-releases-and-deploys)). The original npm
commands and full validator do not depend on Nx.

## Inputs and outputs

Each project reads its own root, its dependencies' roots, and the specific root
files it consumes. That is what makes affected mean something per app:

- `desktop`: libraries, the root install (`rootInstall`), and the repository
  files its release and install use (`release`: `fix-node-pty.mjs`,
  `install.sh`, the release guard scripts, `release-continuous.yml`). E2E adds
  its harness (`e2eHarness`). It does not depend on `tooling`.
- `host`: libraries, plus the root install for `typecheck` and `build` and the
  unit runner for `test`. Its build also tracks release packaging inputs and declares `apps/host/dist`. `web` and `tooling` depend on it, so a
  Host-only change selects `host`, `web` and `tooling` and never the Desktop release.
- `control`: shared contract sources, root install for typecheck/build and the
  unit runner for tests. Its build declares `apps/control/dist`. It also has an
  explicit **test-only** dependency on `desktop`: `apps/control/src/routes/stack.test.ts`
  intentionally imports Desktop's GoTrue and loopback sign-in flow. This is a
  conservative project-wide edge, not a production cross-app import or an auth
  abstraction. Desktop does not depend on Control or Web, so the graph stays
  acyclic and no library depends on an app. Web depends on Control; a Desktop
  auth edit therefore selects Desktop, Control, Web and tooling. A Control-only
  edit selects Control, Web, site (its deploy inputs consume Control) and tooling.
- `mobile`: shared libraries, the root install, the shared Vite realm policy,
  and the Android workflow and tooling it uses. It does not depend on `web`.
- `site`: `apps/site` plus the `deploy` inputs for the combined image (includes
  Web and Control). Its root plus `deploy` must equal `deploy-site.yml`'s path filter
  (tested). Screenshots are captured by hand from Desktop and committed, so a
  Desktop change does not redeploy the site.
- Libraries: their roots, the root install and `vitest.config.ts`.
- `schema`: `supabase/` and root `package.json`.
- `tooling` runs the whole-workspace checks, so its `workspace` input covers
  every tracked and nonignored untracked file except `.nx`. Nothing depends on
  `tooling`, so docs and CI edits select only it.

Root `package.json`, `package-lock.json` and `nx.json` still select every
project (Nx's own rule for dependency and workspace configuration changes). The
measured per-file matrix lives in `tools/scripts/nx-affected.test.ts`.
Ignored or checkout-external mutable inputs are not a complete cache contract.

Lint and typecheck declare `outputs: []`: ESLint uses no disk cache and
TypeScript uses `--noEmit` without incremental state. Desktop build declares
`apps/desktop/out`; site build declares `apps/site/dist` and
`apps/site/public/og.png`. These declarations describe fresh outputs, not a
cache-restoration guarantee. Deleted-output restoration is inapplicable to
output-free checks and is not promised for uncached builds.

## Why caching stays disabled

The pinned Nx 23.2.1 runtime hasher can hash a runtime-command failure rather
than reject the task. A pre-lookup fingerprint experiment rejected NODE_PATH,
but Nx executed the check successfully and a repeated forbidden invocation
hit that cache entry. Therefore a runtime-input exception is **not** a
fail-closed cache guard. The rejected experiment is not production machinery.

Any future cache proposal must prove a real pre-lookup/read/write boundary,
not a command-time guard or a nonce. NODE_OPTIONS, NODE_PATH and npm shell/node
configuration can reference mutable external code. Hashing only their strings
is insufficient. Supported environment, OS/architecture, Node version/ABI,
Electron/tool versions, own-install origins and consumed untracked or ignored
configuration must be modeled before any target becomes eligible.

Desktop build additionally has three Vite roots, mode/env files and injected
overrides. Site build has font/Sharp/social-image side effects. Unit suites
consume subprocess, git, install and native state. E2E, DB lifecycle, native
rebuild, install, interactive, probe, provider, package, sign, release and deploy
operations are never cache candidates here. No node_modules, credentials,
session/pi/browser homes or DB data are cache outputs.

## What CI selects

`changes` asks Nx for affected projects between the PR merge commit and its
first parent. Nx follows both static and implicit graph edges and considers
named workspace inputs. Main pushes, `.github/` changes and failed/invalid
scope queries run all jobs. `checks`, `unit` and `host-brain-package` run for
every project regardless of scope; `CI result` aggregates them and the jobs
below, requiring `changes` to succeed even if optional jobs skip.

| Nx project      | Additional PR CI jobs for a change confined to this project                       | Where it ships                                                                   |
| --------------- | --------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `desktop`       | `e2e`, `control-schema`, `web-e2e` (Web)                                          | `release-continuous.yml`                                                         |
| `host`          | `web-e2e` (Web, builds Host in setup)                                             | `release-host.yml`                                                               |
| `site`          | `site`                                                                            | `deploy-site.yml`: production image                                              |
| `control`       | `control-schema`, `web-e2e` (Web), `site`                                         | `deploy-site.yml`: API in production image                                       |
| `web`           | `web-e2e` (Web), `site`                                                           | `deploy-site.yml`: PWA in production image; rollout flag controls public serving |
| `mobile`        | `android`, `web-e2e` (Expo realm)                                                 | `release-mobile.yml`: Android APK and AAB; no iOS release                        |
| `brain-client`  | `e2e`, `control-schema`, `web-e2e` (both), `android`                              | Desktop, Host and Mobile through consumers                                       |
| `brain-runtime` | `e2e`, `control-schema`, `web-e2e` (Web)                                          | Desktop through consumers                                                        |
| `memory-engine` | `e2e`, `control-schema`, `web-e2e` (Web)                                          | Desktop through consumers                                                        |
| `client-ui`     | `e2e`, `control-schema`, `web-e2e` (both), `android`, `site`                      | Desktop, Mobile and site image                                                   |
| `host-client`   | `e2e`, `control-schema`, `web-e2e` (both), `android`, `site`                      | Desktop, Host, Mobile and site image                                             |
| `pi-extensions` | `e2e`, `control-schema`, `web-e2e` (both), `android`, `site`                      | Desktop, Host, Mobile and site image                                             |
| `remote-api`    | `web-e2e` (both), `android`, `site`                                               | Mobile and site image                                                            |
| `runtime`       | `e2e`, `control-schema`, `web-e2e` (Web); `site` for the package manifest         | Desktop and Host; manifest is also a site image input                            |
| `shared`        | `e2e`, `control-schema`, `web-e2e` (both), `android`, `site` (source or manifest) | Desktop, Host, Mobile and site image                                             |
| `schema`        | `control-schema`                                                                  | Reviewed Supabase migration process; no automatic schema deploy                  |
| `tooling`       | None by default; app named inputs can opt in                                      | No standalone release                                                            |

These are conservative CI selections, not claims about which bytes are linked.
Libraries do not publish independent artifacts. A file named as an input by
another project can also select it. The Desktop Linux leg runs the whole e2e
suite; macOS runs only `@macos` in CI and the full suite nightly.

The Control → Desktop test edge participates in the per-file matrix,
including explicit cases for `gotrue.ts` and `loopback.ts`. It conservatively
selects Control and its Web consumer for any Desktop edit. The edge changes no
production boundary, does not enable caching and does not start the isolated stack test.
Site has no Desktop input, so a Desktop-only edit does not select site.

The full validator always runs an unsigned Desktop build, including with
`SKIP_E2E=1`. Normal E2E retains its own build, deliberately duplicating it rather
than changing the E2E command's freshness guarantee.

## Resource bounds

Nx runs at most three tasks by default. Every Nx unit target bounds Vitest to
two workers, including graph checks. Three simultaneous unit tasks can thus
use six workers; choose a smaller `--parallel` on constrained machines.
`VITEST_MAX_WORKERS=2 npm run validate` bounds the validator's unit workers.
Desktop E2E retains its single Playwright worker.

There is no Cloud, daemon or inference. Explicit `cacheDirectory: .nx/cache`
keeps default state per worktree instead of the pinned Nx version's per-user
shared-cache relocation. Do not override it to share writable state.

Regression checks enforce the uncached policy, declared outputs and worker
bounds without depending on Nx preserving its runtime-error behavior. Acceptance
requires repeated protected tasks to execute fresh and original uncached
validation. To roll back scheduling only, restore `parallel: 1` and remove unit
env overrides; cache remains disabled and graph/install boundaries stay intact.

## Per-app releases and deploys

- **Desktop** (`release-continuous.yml`): on a `main` push, the guard releases
  only if Nx `desktop` is affected between the last published release tag and
  the pushed commit (`tools/scripts/release-scope.mjs`). Packaging starts at
  once, beside CI, into a draft; `finalize` publishes only after the `ci` job
  sees successful push CI for that exact SHA (the newest attempt wins), and a
  failed or cancelled CI deletes the draft. It
  compares against the last release, not the previous commit, so a Desktop
  change still ships when a newer push cancels its release run. A missing
  release, a tag off this history, or any git/Nx/install failure releases.
  Manual `workflow_dispatch` is main-only and waits for the same exact-SHA CI;
  it bypasses only affected selection, never CI or `Skip-Release: true`. Every checkout is pinned to that SHA.
  Tag pushes do not build another Desktop release.
  One release builds macOS and Linux into a draft. All platform jobs,
  binary/manifest presence checks and checksum generation must pass before it
  becomes latest. A failed or cancelled build leaves the previous release live;
  rerun the workflow to resume the same SHA's draft. Existing published tags
  remain no-ops. Release cadence, versioning, asset names and update URLs are unchanged.
- **Host** (`release-host.yml`): after CI passes on a `main` push, it publishes
  the next patch version only if Nx `host` is affected since the newest
  `host-v*` tag (the same helper, `release-scope.mjs <tag> host`, where every
  doubt releases) and no `Skip-Release: true` trailer stops it. Manual
  `workflow_dispatch` is main-only, takes an optional version and bypasses
  affected selection. Both verify exact-SHA CI and run one at a time.
- **Mobile** (`release-mobile.yml`): after exact-SHA push CI succeeds, compare
  Nx `mobile` against the newest `mobile-vX.Y.Z` tag and publish if affected.
  See [Android releases](updates.md#android-releases).
- **Site, Control and Web** (`deploy-site.yml`): a `main` push touching its path filter (equal to
  the `site` project's root plus `deploy` input) deploys after exact-SHA CI,
  waiting up to 90 minutes for it because CI queues on shared self-hosted runners,
  unless the hold variable or a `Skip-Release: true` trailer stops it.

Schema, docs and CI-only merges ship nothing.

## GitHub retention

`Continuous Release` starts on the main push and publishes only after exact-SHA
CI succeeds. These policies do not introduce build caching.

- Site browser evidence uploads only on job failure or when the PR event carries
  the `keep-ci-artifacts` label. Add the label **before the next push**; rerunning
  an older event does not refresh its labels. These artifacts expire after
  three days. Desktop E2E failure reports retain seven days.
- `cleanup-pr-caches.yml` removes only `refs/pull/<number>/merge` and `/head`
  caches when that PR closes, including forks. The privileged close hook uses
  trusted default-branch inline code, never checks out the PR and never executes
  its contents. Named-branch caches are untouched. Late cache uploads still
  expire through GitHub's seven-day eviction policy.
- Docker build records use three-day retention. Published releases and tags
  are not automatically pruned: they are installation and rollback URLs, not
  Actions artifacts. Failed drafts are retained for retries; delete an obsolete
  draft only after confirming no release run still owns it.

The repository keeps the 10 GiB Actions cache cap. Main requires a PR and the
existing eight CI checks, with no mandatory approval count; force-push and
branch deletion are blocked. These protections and dependency alerts are
GitHub repository settings, not configured by a workflow.
