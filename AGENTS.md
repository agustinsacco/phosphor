# AGENTS.md

Instructions for coding agents in this repository. `CLAUDE.md` only imports this
file, so edit this one. Keep it short: detail belongs in the linked doc.

Phosphor is an Electron desktop app that wraps the **pi coding agent**
(`@earendil-works/pi-coding-agent`): one `pi --mode rpc` subprocess per live
session, spoken to over JSONL on stdio. Phosphor never imports pi's code; the
protocol is hand-mirrored in `libs/shared/src/rpc.ts`. The same client UI also
runs as a PWA (`apps/web`) against the Host CLI (`apps/host`).

**Maps.** [README.md](README.md#repo-layout) has the repo tree, the only copy.
[docs/README.md](docs/README.md) indexes the docs. Everything in `docs/` is present
tense: how Phosphor behaves **now**, one living contract per surface. Two
exceptions: [known-issues.md](docs/known-issues.md) holds defects that reproduce
today, and [future-features.md](docs/future-features.md) holds directions that are
not built. A feature moves into its surface's living doc and leaves that file in
the same diff that builds it. [remediation.md](docs/remediation.md) tracks the
engineering remediation and what is left of it.

## Commands

```bash
npm run dev          # Electron + Vite with HMR (needs pi on PATH)
npm run dev:web      # the renderer in a browser, against the mock API
npm run typecheck    # all-file audit + Desktop/tests, libraries, Host, Control, tooling, site
npm run lint         # eslint + typed oxlint (suppression ratchets) + the dead-mock check
npm run format       # prettier --write
npm test             # vitest unit tests
npm run test:e2e     # builds, then Playwright-Electron against the pi stub
npm run test:e2e:web # the PWA in Chromium and WebKit
npm run validate     # all of the above, quiet: PASS/FAIL summary + a log file
npm run check:pr     # before a PR: CI's checks + unit tests + the e2e specs you changed
```

Install with `npm ci`, `npm ci --prefix apps/site` and `npm ci --prefix apps/mobile`. [Testing](docs/testing.md)
owns the commands, frozen-test rules, coverage evidence, size budgets and lint
ratchets. CI always runs typecheck, lint, `prettier --check .`, unit tests and
the size ratchet; on a PR it runs the e2e suites, Supabase and site only for the
apps the PR affects. Run `npm run check:pr` before opening or updating a PR: it
runs those checks and the e2e spec files you changed. Also run the Desktop e2e
specs for what you touched (IPC, session lifecycle or a visible UI flow) and web
e2e when touching `libs/client-ui` or `libs/host-client`.
`SKIP_E2E=1 npm run validate` stops before the slow part. E2E windows never
appear on your screen.

## Architecture in six facts

1. **One runtime owns This Mac’s lanes per launch.** Desktop main decides before
   starting sessions: in-app, or the [local service](docs/local-service.md) over
   its owner socket. Packaged macOS and Linux builds default to the service (a
   per-user launchd agent or systemd user unit): Desktop installs it in standby
   while in-app, then moves lanes to it once, at a later launch. In service mode do not fall back to in-app data or start a
   second runtime on disconnect. The sandboxed renderer is UI over typed IPC;
   Electron bindings stay in main, reusable Node logic in `libs/*`.
2. **IPC is a typed contract.** A new channel is an entry in its prefix's map under
   `libs/shared/src/ipc/`, a handler in `apps/desktop/electron/ipc/<prefix>-handlers.ts`,
   and a case in `libs/client-ui/src/dev/mockPhosphor.ts` if the browser harness
   uses it. `apps/desktop/electron/ipc.ts` is only the composition root; the
   session registry is `apps/desktop/electron/registry.ts`.
3. **RPC to pi goes through `libs/client-ui/src/lib/rpc.ts`** (`piCall` / `piCallOk`),
   which unwraps the `{success, data?, error?}` envelope and surfaces failures on
   the session's chat. Lint rejects a raw `window.phosphor.piCommand`.
4. **`libs/shared/src/rpc.ts` mirrors pi's protocol** with compile-time drift
   guards (`_NoMissingResponseKeys` / `_NoExtraResponseKeys`): a new RPC command
   updates the command union and `RpcResponseDataMap`, or it won't compile.
5. **Sessions have independent owners, not a fleet orchestrator.** An agent can
   act on another lane or machine through the [governed catalog](docs/agent-control.md),
   not a second spawn path. Desktop and Host bind `libs/session-runtime/src/pi/`;
   all callers share the owner's admission and path locks. There is no idle
   process reaper ([known-issues.md](docs/known-issues.md) S11). Routines run on
   their execution machine. The [Host](docs/host.md) owns pi's environment, a
   loopback grant API when enrolled, and a private Unix socket in local mode.
   Control holds identity and machine metadata, not lane contents or private keys.
6. **Stores (`libs/client-ui/src/stores/`, zustand) project main-process state.**
   `files.ts` and `terminal.ts` are keyed `byWorkspace[path]`; their selectors
   return a shared frozen empty value, so never mutate it or inline a fresh `{}`.
   The current workspace is `useActiveWorkspace()`, not a global.

## Engineering rules

From the 2026 engineering review. The first three are enforced by CI; the rest
are on the author and the reviewer.

- **Size.** Source files ≤ 400 lines, functions ≤ 80, test files ≤ 800.
  `tools/scripts/size-budget.mjs` gives old offenders one-way ceilings and fails
  new ones. Split by responsibility, not to dodge the count.
- **No unhandled promises.** `no-floating-promises` and `no-misused-promises` are
  errors wherever a TS project owns the file. Await it, return it, or `.catch` it
  into a visible failure; `void` only when the callee handles its own errors.
  `oxlint-suppressions.json` records older violations and only shrinks, as
  `eslint-suppressions.json` does for the other rules: never add to either to
  land a change.
- **No dead mocks.** `npm run lint` fails on a `vi.mock` of a module the test never
  loads. Moving or renaming a module means retargeting its mocks.
- **One home per helper.** Search before writing one. Path checks, process-tree
  kills, print-mode runners and fake hosts were each copied two to four times and
  drifted apart. Shared code lives in a `libs/*` package, imported through its
  `@phosphor/<lib>/…` subpath (lint and boundary tests enforce this).
- **Pin behaviour before changing it.** A refactor starts with a characterization
  test that passes on the old code; a fix starts with a regression test that fails
  on it, committed first ([testing.md](docs/testing.md#characterization-and-freeze-rules)).
- **Contracts change deliberately.** IPC maps, the Host protocol, the control API
  and extension status keys have freeze tests. Change both ends in one diff.
- **A screen that loads data must recover.** Load only once what it needs is
  ready (for example, its lane is active), and load again when that changes. One
  failed load must not leave a permanent error; test the failing first attempt.
- **Shared UI runs in two shells.** `libs/client-ui` talks only to
  `window.phosphor`, which Electron's preload and the PWA's Host bridge both
  provide. No Electron or Node imports there.
- **Main stays green.** If main is red, fix it in its own PR first. Never merge on
  a red or skipped check.

## Sharp edges

Read the linked doc before touching any of these.

- In-app session files are edited only through `apps/desktop/electron/pi/session-mutation.ts`,
  inside the path lock resume and deletion share; never call `session-writer.ts`
  directly ([pi-integration.md](docs/pi-integration.md#sessions-on-disk-drives-the-sidebar-without-spawning-processes)).
- JSONL framing is strict LF through `JsonlDecoder`, never `readline`, which splits
  on U+2028/U+2029 inside JSON strings.
- `libs/session-runtime/src/pi/pi-paths.ts` is the only source of pi's session
  layout and cwd mangling; `apps/desktop/e2e/fixtures/pi-stub.cjs` copies the
  mangling, so keep them in sync.
- `pi -p` waits for stdin EOF: never run it through `execFile`/`exec`, spawn it
  through `print-mode.ts` ([pi-integration.md](docs/pi-integration.md#process-model)).
- A live session's title comes from the chat store's `meta.sessionName`, because
  pi writes the file late and the scan lags (same doc, Sessions on disk).
- `apps/desktop/electron/store.ts` builds its electron-store lazily, so E2E can
  redirect `userData` first.
- E2E env hooks (`PHOSPHOR_PI_STUB`, `PHOSPHOR_E2E_WORKSPACE`,
  `PHOSPHOR_TEST_USER_DATA`, `PHOSPHOR_LOCAL_DAEMON_SOCKET`, `PHOSPHOR_LOCAL_DAEMON_CONFIG`, `PHOSPHOR_E2E_OWNER_KEY`,
  `PHOSPHOR_MIGRATE`, `PHOSPHOR_E2E_SERVICE_FEATURES`, `PHOSPHOR_MIGRATION_CRASH_AT`, `PHOSPHOR_E2E_LOCKED_POLICY`) stay gated on `!app.isPackaged`. Ungated, they are
  env-triggered code execution in a shipped app.
- `bootstrapSession` learns the session path asynchronously, so last-session
  persistence lives in two places in `stores/sessions.ts`. Read its comments
  before simplifying.
- Session-dir watchers follow sidebar group visibility. No unbounded watch paths.
- Old Claude Code transcripts hold marker blocks pi never emits. Read
  [extensions.md](docs/extensions.md#how-provider-transcripts-render) before
  touching transcript rendering, tool UX or sub-agent UI.
- Claude is a separately versioned pi provider (`pi-claude-cli >= 0.10.0`); pi owns
  its prompt, tools, compaction and thinking. No per-provider compaction toggles.
  Read [cli-providers.md](docs/cli-providers.md) and
  [provider-symmetry.md](docs/provider-symmetry.md) before changing either side.
- Every interactive session shares one provider-blind context budget
  (`sessionContextBudget`, default 200k); in-run cap changes wait for `turn_end`
  or `agent_settled` ([cli-providers.md](docs/cli-providers.md#one-context-budget)).
- Pi loads six bundled extensions plus the ops and Brain bundles when enabled. `worktree-paths.ts` refuses tool calls that
  escape a worktree; its four conditions are narrow on purpose. `tool-name-guard.ts`
  rewrites malformed tool names before pi persists them
  ([extensions.md](docs/extensions.md)).
- Status keys (`phosphor-*`, `claude-*`) and widget payloads are unchecked wire
  contracts ([extensions.md](docs/extensions.md#the-status-channel-is-a-wire-contract)).
  Sub-agents are pi-subagents on both providers ([chat.md](docs/chat.md#sub-agents)).
- Native modules compile on the release runner and inherit its glibc. Release
  jobs pin runner images (never `*-latest`) and the Linux floor is glibc 2.35,
  checked by `tools/scripts/check-glibc-floor.mjs`
  ([desktop-build.md](docs/desktop-build.md#native-modules-and-the-glibc-floor)).
- macOS updates by swapping its own bundle beside the installed `.app`
  ([updates.md](docs/updates.md)).
- MCP credentials belong to pi. Phosphor never holds a token or answers a dialog
  ([mcp.md](docs/mcp.md#settings--connectors)).

## Conventions

- Tests live beside their subject as `*.test.ts` until RL-03 moves them to `test/`
  folders; shared inputs go in sibling `__fixtures__/`. DOM suites opt in with
  `// @vitest-environment jsdom`. Prefer testing pure logic over components. See
  [Testing](docs/testing.md#layout-and-helpers).
- Modals use `ModalOverlay` (`libs/client-ui/src/components/Modal.tsx`), which owns
  depth-aware Escape. No window-level Escape listeners in modal content.
- UI follows [style-guide.md](docs/style-guide.md). Radii stay tight: `rounded-md`
  for rows and cards, `rounded-lg` for dialogs, `rounded-composer` only for the
  composer. `rounded-xl` and larger are a lint error.
- Never call `window.prompt`: Electron makes it throw. Use `promptText` /
  `presentText` from `libs/client-ui/src/stores/prompt.ts` (lint enforces it).
- Choose behaviour by a `Platform` capability, never by screen width: in
  `libs/client-ui/src` only `components/`, `platform/` and `shell/` read
  `Platform.formFactor` (lint enforces it). A new Desktop/browser difference is a
  capability listed in `platform/Platform.test.ts`
  ([Web client](docs/web-client.md#shared-pages-and-responsive-shells)).
- Model-authored HTML renders only in a sandboxed iframe over
  `phosphor-artifact://` (`artifact-protocol.ts`), never `srcdoc`. The iframe never
  gains `allow-same-origin` and the policy never gains a `connect-src`.
- `phosphor-file://` (`fs/file-protocol.ts`) serves only what `grantPreview`
  granted by token, never a path from the URL. New schemes join the single
  `protocol.registerSchemesAsPrivileged` call in `main.ts`; a second call is dropped.
- Aliases: `@/` is `libs/client-ui/src/`, `@phosphor/shared/` is `libs/shared/src/`
  (`@shared/` is a legacy alias for it).
- No dated write-ups: git is the history and the commit message holds the
  reasoning. If a change makes a `docs/` file wrong, that file is in the same diff.
  Fixing a [known issue](docs/known-issues.md) deletes its row in the same diff.

## Running the app

Use isolated `PHOSPHOR_TEST_USER_DATA` for dev against a migrated machine. Dev does not take over service-owned data; see the [launch gate](docs/local-service.md#installation-and-launch).

`npm run dev` needs `pi` on PATH (`npm i -g @earendil-works/pi-coding-agent`,
Node ≥ 22.19); without it This Mac's home shows the pi setup (Hosts still work). `apps/desktop/vite.config.ts`
mirrors the `renderer` block of `apps/desktop/electron.vite.config.ts`; keep them in
sync. The `/run` and `/e2e` skills cover both flows. Never run a packaging build
in the main checkout ([desktop-build.md](docs/desktop-build.md#never-package-in-the-main-checkout)).

## Debugging a failing session

`~/Library/Logs/Phosphor/phosphor.log` (Linux: `~/.config/Phosphor/logs/`) records
pi's spawn argv, stderr, unexpected exits, crashes and the inherited `PATH`. An
assistant message with empty content and `totalTokens: 0` means the provider failed
before the model ran: read the provider's own transcript (for `pi-claude-cli`,
`~/.claude/projects/<mangled-cwd>/<session-id>.jsonl`, field `result`). If
`cd /tmp && echo hi | pi -p` fails too, it is not a Phosphor bug. The `/debug` skill
has the full procedure.
