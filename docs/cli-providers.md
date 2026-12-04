# 14 — Subscription CLIs as pi providers

Phosphor reaches a paid coding agent through its **own CLI**, spending the
user's subscription instead of an API key. One has shipped:
`@saccolabs/pi-claude-cli`, which drives Claude Code. This document is the
Phosphor-side contract for it, why it is shaped that way, and why there is no
Codex equivalent. What a Claude session shares with a native one, every known
difference, and how to check a change are in
[provider-symmetry.md](provider-symmetry.md).

## Current Claude integration

Phosphor requires **`pi-claude-cli >= 0.10.0`**. pi owns the prompt, active tools,
conversation, compaction and thinking level. The official Claude Code CLI supplies model access
and subscription authentication, not a second coding-agent configuration.

`claudeProviderSpawnEnv` sets `PI_CLAUDE_CLI_CONTEXT=pi` on every pi spawn so an
inherited legacy policy cannot change behavior when a session switches to Claude.
The provider uses pi's system prompt, advertises only the request's tools through
MCP, and executes every tool in pi, including read/edit/bash. Native Claude tools,
independent memory/skill/MCP discovery and CLI compaction are disabled. Explicit
host guards and managed policy remain in force; bare mode is not used.
This includes pi's request-local directive overrides and refreshed AGENTS.md /
CLAUDE.md blocks; the CLI does not load a second copy.

One warm CLI process serves matching follow-ups and pi tool handoffs. It is a
disposable cache: model switches, changed prompts/tools, branch rewrites and
compaction retire it. Phosphor parks it for an hour between turns
(`PI_CLAUDE_CLI_KEEPALIVE_MS` in `claudeProviderSpawnEnv`, over the provider's
ten-minute default) because that is how long Claude Code keeps a
subscription's prompt cache, and a retired process costs the next turn a full
cache write ([provider-symmetry.md](provider-symmetry.md#cost-and-process-lifetime)).
Sub-agents are the exception: `PI_SUBAGENT_CACHE_RETENTION=short` asks for
five-minute entries on a child's requests, as Claude Code does for its own
sub-agents, and from pi-claude-cli 0.11.0 the child's process parks for five
minutes too. A thinking-level change does not retire the process: the provider applies it
to the warm process before the next turn, as the request pi's own Anthropic
provider would send (`off` disables thinking, other levels send pi's budget or
effort, with thinking summaries). The picker lists the levels pi reports for
the model; the provider drops `minimal` on adaptive models, where it equals
`low`. Returning to Claude imports pi's current context, including
native-provider turns. No new Claude transcript or resume sidecar is written.
Imports use role-labelled text plus images because the CLI print interface is
not a direct structured-history API; this is continuity, not identical wire input.

- **An account is a credential slot.** `CLAUDE_SECURESTORAGE_CONFIG_DIR`
  scopes the CLI's credential without relocating its projects or settings.
  `CLAUDE_CONFIG_DIR` is used only for isolated usage probes.
  Phosphor holds several Claude logins and picks one per session at spawn
  (`libs/session-runtime/src/claude/`, with machine-specific adapters;
  routing modes `specific | ordered | round-robin`, with cooldowns keyed off the
  window each account last exhausted). The credential
  is fixed for the life of the process; moving a lane is a respawn.
- **Each account's `/usage` probe runs in its own config dir**
  (`<userData>/claude-accounts/usage/<id>`, `usageProbeEnv` in
  `libs/session-runtime/src/claude/routing.ts`). The probe starts in a temporary
  working directory, not the lane or the user’s home, so project instructions,
  settings and MCP configuration from those directories do not load.
  The CLI caches a usage snapshot in
  `.claude.json` under that file's shared `oauthAccount`, answers from it for
  a minute without asking, and falls back to it for an hour when the endpoint
  fails. On the shared `~/.claude.json` one account's numbers were shown for
  another. The private dir also has no local transcripts, so the CLI's
  machine-wide "What's contributing" block no longer appears per account. Its
  `oauthAccount` comes from the account's own token and backfills a missing
  `orgId` only when its email matches the stored account.
- **Account state never enters turn content.** Rate limits arrive on the
  `claude-rate-limit` status key
  ([extensions.md](extensions.md#the-status-channel-is-a-wire-contract)).
- **Model list comes from pi**, not the CLI
  ([extensions.md](extensions.md#updating-the-cli-does-not-add-new-models)).
- **One-shots pass `claudeOneShotEnv()`.** Every `pi -p` spawn sets
  `PI_CLAUDE_CLI_KEEPALIVE_MS=0`, or the warm child keeps the run alive for ten
  minutes after it has printed its answer. The same env sets
  `PI_CLAUDE_CLI_EPHEMERAL=1`. Under pi ownership the provider writes no CLI
  transcript, session-map entry or stored prompt anyway; the flag stops a
  provider running the legacy policy from saving all three for every naming
  run.

Phosphor checks the package version before starting or switching to Claude.
The provider must be published separately. Guided Host setup offers its installation
alongside headless-safe subagents and web access with explicit consent; ordinary
session startup never installs or upgrades packages. Claude Code 2.1.263+ is required.

### Compaction has one owner

pi owns compaction for every provider. Phosphor does not force a different
setting at spawn or model switch. The Agent settings, the context budget and
the session toggle apply to Claude like any other provider
([One context budget](#one-context-budget)), and the context meter measures a
Claude session the same way. The old Claude-only context-window preference
became that budget (`apps/desktop/electron/prefs-migrations.ts` carries a stored value
over).

Older Phosphor sent `set_auto_compaction` at every spawn and model switch, off
for Claude, and pi saves that command to its global `settings.json`. An install
whose last session ran on Claude was left with `compaction.enabled: false`, so
now that the CLI never compacts, nothing would compact on any provider.
`apps/desktop/electron/pi/compaction-reset.ts` turns that `false` back to `true` once,
before the first pi spawn, and records the check in the `compactionResetChecked`
pref. A later `false` is the user's and stays. A `settings.json` that does not
parse is left alone and checked again next launch.

### Existing sessions

The provider automatically detaches an old Claude pairing on the next default
request and imports the current pi history. No manual reset or fresh pi session
is needed. Old Claude transcripts are retained as archives, never resumed.
Historical native-tool markers may contain only previews; missing historical
results cannot be recovered from those pi records. New tool calls/results are
normal pi messages. Legacy markers remain readable for old records.

### Quota checkpoints on a Host

A Host operator can opt in individual saved sessions with `quotaCheckpointSessions` in the Host config. The value is a list of absolute pi session `.jsonl` paths. The default is empty. A fork or another lane in the same folder does not inherit this choice.

For an opted-in interactive Claude lane, the first applicable reading at or above 95% after a tool batch can send one native pi `steer` request. It asks the agent to record completed work, identify uncertain actions, and yield. The request does not stop tools. An agent can ignore it. Phosphor does not retry an uncertain delivery or treat `agent_end` as a safe stop. The Host never takes this action for an unreadable config or a stale reading. Codex usage stays advisory because stock pi does not report the account that billed a turn.

With `quotaHandoff: true` the Host also moves the lane, Claude to Claude, once the checkpoint run settles. Without it, review the transcript after `agent_settled` and switch accounts manually. The automatic move, in order:

1. Skip it if the run was aborted.
2. Ask pi with `/phosphor-liveness` whether a turn or sub-agent work is live. pi-subagents reports into the same liveness registry `/phosphor-reload` reads. Anything but `idle`, an unknown command, or a new run since the settle leaves the lane where it is.
3. Pick the first account in routing order that is signed in, not held, and has a reading under 15 minutes old with every window under 80%. A candidate without such a reading is read once, up to three of them. Unknown usage never qualifies.
4. Post "Moving this lane to …" to the lane, then run the same fenced stop, rebind and resume as **Switch account**. The move checks the switch and the no-new-run condition before and after the stop.
5. Send one prompt asking the agent to continue from its checkpoint without repeating completed tool calls. It is never retried.

A refusal leaves the lane running on its current account with a notice. A failed move leaves the lane stopped, as a manual move does, and logs `quota.handoff_failed` with a token code. The model, transcript and lane stay the same; nothing crosses providers.

### One context budget

Interactive sessions share a **context budget** (Settings → Agent → Context
budget, `AppPrefs.contextBudget`, default 200k): an effective context window,
never larger than the model's catalogue capacity, whatever its provider.
The rule is `sessionContextBudget` in `libs/shared/src/context-budget.ts`.

It matters most on Claude Code. pi's catalogue gives most Claude models a 1M
window, so pi's own threshold (`contextWindow - reserveTokens`) would let a
Claude session grow to ~984k before compacting, every request re-reading all
of it. Held to the budget, it compacts where the CLI's own auto-compact used
to cut it.

- **Enforced by pi before prompts and between tool cycles**, not just after
  the entire agent run. The bundled context extension loads
  `libs/pi-extensions/pi-ext/context-budget.ts`, which uses `pi.setModel` with cloned metadata to
  cap the session window. pi retains its normal response reserve: a 400k budget
  with the default reserve compacts above 383,616 tokens. Catalogue models and
  global pi settings are unchanged. Phosphor requires pi 1.2.0 or newer.
- Desktop and Host stage the cap with `/phosphor-context-budget` at startup.
  Before a `prompt`, they read pi's state (again if a reload may have taken
  effect) and the current budget setting. They restage if the budget, session,
  model, effective window or auto-compaction state differs from the last stage,
  or if a reload, model/session command or slash command invalidated it. A
  failed stage is retried on the next prompt. A streaming snapshot doesn't
  guarantee the prompt will join the run: a `prompt` with a stale budget still
  stages, but unchanged prompts and queue-only `steer` and `follow_up` do not.
  Desktop also stages changed preferences in live lanes; the auto-compaction
  toggle stages immediately. The budget command runs no model. Idle changes
  apply immediately; during a run the cap changes at the next completed tool
  cycle or settlement, never during an active request. Model switches reapply
  the cap. Smaller windows are never enlarged, and opting out restores the
  catalogue capacity.
- **Sub-agents get the same cap.** The command also sets `PHOSPHOR_CONTEXT_BUDGET`
  in pi's environment, and children load `context-budget.ts` through
  `subagent-children.ts` and start from it ([chat.md](chat.md#sub-agents)).
- The settlement check remains an idle fallback, not the primary enforcement.
  A single response/tool batch may overshoot; the next model request compacts.
  On Claude the overshoot can be one response larger, because the provider
  reports context without its output
  ([known-issues.md](known-issues.md#context-budget-and-compaction) C1).
- **Smaller windows keep pi's native limit**: on a 200k model (Claude Haiku
  4.5, for one) pi fires at `contextWindow - reserveTokens`, ~183k with the
  default reserve, before the default budget would.
- The session's ⋮ auto-compaction toggle opts it out. `auto`/`off` remove the
  budget, not pi's native compaction.

RPC `compact` aborts a running turn, and pi rejects prompts during requested
compaction. `withBudgetCompaction` serializes checks and state-changing
commands through completion, including slow compactions. Reads and interrupts
remain available; an interrupt cancels queued commands and pending checks.
The idle RPC fallback is paused while a routine owns the session because its
runner prompts pi directly. The native window cap still applies to routines;
pi serializes their compaction inside its own loop.

The value grammar is the old Claude setting's, so a carried-over value keeps
its meaning: `k`/`M` suffixes, 100k–1M, and bare numbers below 100k are
thousands (`500` = 500k).

## Why a bridge for Claude, and not for Codex

Both vendors sell a subscription with an OAuth flow. Only one lets a
third-party client use it.

| Vendor        | Using the subscription's OAuth token in your own client                                     | Therefore                                         |
| ------------- | ------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| **Anthropic** | **Prohibited** for Free/Pro/Max tokens, and blocked server-side                             | The official binary is the only path → **bridge** |
| **OpenAI**    | **Permitted**; pi is named by the Codex lead as a supported client for Sign in With ChatGPT | pi's native provider is the sanctioned path       |

What Anthropic prohibits is **token extraction**: lifting a subscription
credential into a client that is not Claude Code. It does not prohibit driving
the official binary; Anthropic's own help pages name `claude -p` and
third-party app usage as supported ways to spend a subscription. So
`pi-claude-cli` is not one option among several. It is the only way to reach a
Claude plan from Phosphor, precisely because it delegates to the official
client rather than borrowing its credentials.

For Codex, pi already ships the ChatGPT OAuth flow and the `openai-codex`
provider against the same backend the binary uses, exposed as an ordinary pi
provider with `/login`. A CLI bridge would add only Codex's own harness
(sandboxing and approval gates), which is machinery pi would suppress rather
than use. **No `pi-codex-cli` is planned.** Revisit only if a capability turns
up that is reachable through the binary and not the backend.

The load-bearing design decision either way: **the adapter is a pi extension,
not a Phosphor feature.** It registers a provider inside pi's process. Phosphor
learned nothing, and `libs/shared/src/rpc.ts` did not change once.

```mermaid
flowchart TB
  subgraph R["Phosphor renderer — sandboxed UI"]
    UI["chat, context meter, settings"]
  end
  subgraph M["Phosphor main — Electron"]
    REG["session registry, one pi per session"]
  end
  subgraph PI["pi — agent loop, tools, session file"]
    LOOP["agent loop"]
    ADP["CLI adapter extension<br/>registers a provider"]
    EXT["Phosphor's bundled extensions<br/>artifacts, context-breakdown"]
  end
  subgraph CLI["the vendor CLI — claude"]
    SUB["owns auth, subscription, its own tools"]
  end
  API["vendor API"]

  UI <-->|"typed IPC"| REG
  REG <-->|"JSONL over stdio<br/>pi --mode rpc -e …"| LOOP
  LOOP <-->|"same process —<br/>a function call, not a pipe"| ADP
  ADP <-->|"stream-json over stdio"| SUB
  SUB <-->|"HTTPS, OAuth credentials on disk"| API
```

## Accounts, in Phosphor

Desktop and Host share the account selection, isolated credential environment,
usage parsing/cache, cooldown and resume-binding implementation in
`libs/session-runtime/src/claude/`. Desktop binds it to electron-store and its
userData directory; the Host uses a private `claude-accounts/accounts.json`
under its state directory. That file holds metadata and file-to-account bindings,
never credentials. Claude owns its keychain entry or private credential file.
Host native and Claude sessions still use the same shared session runtime;
account selection changes only Claude's credential environment, not its prompt,
tools, compaction or thinking. Once pi creates a session file, the Host persists
its spawn account so resuming keeps the same billing identity. Rate-limit status
feeds cooldowns for later spawns, never an automatic mid-turn account switch.
A Host refuses a Claude spawn on invalid account metadata rather than silently
billing the default credential. Concurrent round-robin starts serialize cursor
selection within their execution machine.

The Host's accounts are managed on the same page as This Mac's: Settings, configuring
the Host, → **Extensions → Claude Code**, where sign-ins open a private terminal on the Host.
A Claude lane's usage popover has **Switch account** on This Mac and on a Host:
one component (`AccountSwitcher.tsx`) with the same target rule (`claudeGateway.ts`).
On a Host it needs lane control, asks for settings access if the client lacks it,
reads the Host's accounts for its targets when opened (and again after the
reconnect that grant causes, or on Retry), and sends the same `claude.account`
move. With access already held it also shows This Mac's one-account gate and
cooldown summary, from a providers read kept a minute per Host connection. Each switch
target shows its cached usage windows, reset countdowns and reading age. An absent
reading says “No cached usage”; opening the target list does not start a usage probe. Losing lane
control while picking hides the list until control returns.
A new lane can start on a chosen account. When the new-lane composer's model is
Claude and the machine has two or more signed-in accounts that are not held, an
account chip appears beside the model chip. It reads **Auto account** until the
user picks one. Each row shows that account's cached windows, reset countdowns
and reading age; opening the chip runs no usage probe. The choice belongs to
the unsent draft, in memory only. It is sent once with the start
(`CreateSessionOptions.claudeAccountId` on This Mac in-app,
`lane.create.claudeAccountId` on a Host or This Mac's service) and then
forgotten. It does not change routing or the pinned account. The start fails if
that account is unknown, held, unverifiable, or if pi did not select Claude; it
never falls back to another account. Choosing a non-Claude model drops the
choice. A Host offers the chip only when the client already holds its
configuration grant and its providers settings carry `startAccount: true`.
An older Host drops unknown `lane.create` fields, so without that flag the chip
stays hidden.
Its selected account also feeds readiness and `doctor`; inspection never advances
the routing cursor. Claude CLI default sign-in and a private selected account are
distinct. Reauthentication runs in a fresh credential slot so running processes
retain their original environment. The same email and organization adopts the
new slot without changing account id or transcript bindings; a different
organization gets a separate, distinguishable account. The initial default
account records its organization too, rather than following a later login's
global organization setting.

Resumes derive the provider from the selected transcript branch, including the
last assistant's model, before selecting credentials. Today's global defaults
cannot redirect an older Claude lane to the CLI default. Inspection is read-only:
it reads the transcript backward from its end only as far as the branch's walk
needs (`pi/backward-lines.ts`), on files up to the stopped-lane reader's 2 GiB
bound, 200,000 entries read and 64 MiB per entry. It lets the event loop run at
least once per 16 MiB read, however many lines it skips, and parses the session
header only once an LF or the file's end shows the line is whole. An unreadable,
oversized, changing or cyclic session fails closed rather than guessing its
billing provider. Each refusal keeps its fixed message and carries a token `code`
(`resume-provider-unverified`, `resume-provider-changed`, `transcript-too-large`,
`transcript-line-too-large` or `transcript-index-too-large`), which a Host logs
with a failed resume's `lane.command_error`. A Host also checks pi's
resolved model before its first prompt: fallback to Claude without provisioned
account credentials stops startup instead of using the CLI default. Only the
seeded default account may have no private credential directory. Project defaults
are considered only when pi trusts the folder. Account moves explicitly stop and
resume a saved Claude lane under its current fence, rechecking authorization
before binding and spawn. Their target account is reserved until replacement
startup finishes; concurrent removal is refused, and unknown binding targets fail. They send no automatic prompt, can interrupt work and
incur transcript re-read cost, and may leave a lane stopped after a partial
failure. Cooldowns guide future starts, not automatic mid-turn switching; when
all readings are held, the shared selector treats those cached readings as
advisory rather than refusing every start.

Settings → **Accounts** (`sections/accounts/`) lists the providers pi can
sign into: `openai-codex`, `anthropic`, `github-copilot`, `kimi-for-coding` as
subscriptions, then `xai`, `openrouter`, `radius` as per-token balances. Each
row is a button, a browser tab, and a flip to "Signed in".

pi's `/login` is **TUI-only** (no `pi auth login`, no RPC auth command), so
`apps/desktop/electron/pi/login-flow.ts` drives that TUI off-screen in a pty and parses its
rendering into structured state. Two sign-in shapes are handled: device code
(the user is shown a code) and loopback redirect (pi runs its own callback
server, no code at all). `pi:loginTerminal` is the escape hatch for a provider
whose prompts the driver does not recognise. The provider list is hand-curated
in `libs/shared/src/subscription-providers.ts`, each id verified against
`pi auth check --provider`.

Claude logins are a separate set, under Extensions → Claude Code on every machine
([settings.md](settings.md#claude-code-pi-claude-cli)), because they are
config directories, not pi credentials.

### Usage checks during interactive work

After pi reports a completed tool batch (`turn_end` with tool results), the execution
machine checks a local timestamp for the account that ran the assistant turn. A due
read runs in the background. Lanes using the same Claude slot, or the one native
Codex provider slot, share the read. There is no polling while a command is running
or the lane is idle. Checks do not add a prompt, compact, or change accounts.

The normal interval is five minutes. At 80% used in an applicable window, the
interval drops to one minute. Stale or failed reads back off to five minutes.
At a subsequent batch boundary the lane status strip and its model menu show the
last high reading, including the provider, limiting window and percent used. A
healthy or unavailable reading clears it. Opening the picker runs no usage probe.
Fable's weekly limit applies only to Fable; Codex named meters remain visible in
usage detail but do not trigger a warning without a verified model mapping.

### Catalog inspection on the Host

`claude.accounts` pages account metadata, cached usage and lane bindings. It does
not probe package inventory or authenticate. For current readings, `machine.usage`
combines provider readiness, usage windows or a failure reason per Claude account,
and Codex usage windows and credits when available. Provider and account probes
have independent budgets; a failed or stalled account doesn't hide successful
readings. A total failure is an `unavailable` refusal, not an empty success.
Neither operation returns credentials or starts sign-in. See [Agent control](agent-control.md#inspecting-a-machine).

## Authentication persistence

pi and Claude own durable credentials and their refresh lifecycle. Phosphor does
not expire an account on a timer, synchronize credentials between machines, or
sign out when a settings/usage probe fails. Claude status requires an explicit
boolean `loggedIn`; a missing field or CLI error envelope means **unavailable**,
not signed out, on Desktop and Hosts. Stored identities and routing remain intact.
Reauthentication uses a fresh credential slot, leaving running lanes' credentials
alone. Removing/signing out an account remains an explicit action.

Codex usage inspection runs `pi auth check --credentials --no-refresh`. It must
not rotate a refresh token in a short-lived subprocess that can be terminated
before the updated credential reaches disk. Normal pi sessions own refresh;
usage can be temporarily unavailable until a session refreshes an expired token.
Host provider checks and Desktop readiness checks are also non-refreshing.
These safeguards do not prevent provider-side revocation, subscription expiry,
or failures inside the independently versioned pi/Claude credential stores.

## Two live risks

Both dated and checkable.

**`--bare` will become the default for `-p`.** Claude Code's help describes
`--bare` as a minimal mode where auth is strictly `ANTHROPIC_API_KEY` and
OAuth is never read. `pi-claude-cli` does not pass `--bare`, which is why it
works on a subscription at all. **Never adopt `--bare` as a stronger hermetic
mode**: it would turn every session from "uses your plan" into "requires an
API key". If the `-p` default flips before an opt-out exists, the provider
breaks with an auth error.

**Subscription metering for programmatic use keeps moving.** Anthropic has
announced, reinstated and paused a separate "Agent SDK credits" pool for
`claude -p` and third-party use. Today `claude -p` still draws on the plan's
own limits. If separate metering lands, the bridge keeps working and the
economics change; the plan-limits chip would then need to report the credit
pool instead of the five-hour window. Anthropic has committed to advance
notice, so this is a watch item, not a reason to build defensive machinery.

## What is left to build

- **Extract the kit.** The CLI-agnostic half of `pi-claude-cli` (process
  lifecycle, index re-basing, tool arbitration, account registry, status-key
  publisher) into a shared bridge package, with `pi-claude-cli` as a thin
  adapter whose existing tests are the acceptance criteria.
- **Generalise multi-account.** Routing, per-session binding and cooldowns
  shipped for Claude in Phosphor main and are spelled `claude*`. Lift them
  over the two account shapes (a config directory for a CLI-backed provider; a
  credential record in pi's auth store for a natively OAuthed one) so a second
  CLI-backed provider re-implements none of it.
- **Guard the two risks above.** A startup assertion that the spawned
  `claude` is not running bare, and a check that the plan-limits payload
  still describes subscription usage.

Codex plan usage is read directly from ChatGPT's usage endpoint, using the
OAuth credential resolved by pi. The context popover shows the returned
account windows and workspace credit allowance without a Codex CLI bridge.
See [ChatGPT plan usage](chat.md#what-the-context-meters-popover-shows). This
is an on-demand snapshot, not a mid-turn rate-limit status push.

## Sources

- [Use the Claude Agent SDK with your Claude plan](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan)
  — the credit-pool announcement and its pause; `claude -p` still draws on
  subscription limits today
- [Run Claude Code programmatically](https://code.claude.com/docs/en/headless)
  — `--bare` skips OAuth and needs `ANTHROPIC_API_KEY`
- [Anthropic clarifies ban on third-party tool access](https://www.theregister.com/2026/02/20/anthropic_clarifies_ban_third_party_claude_access/)
  — subscription OAuth is Claude Code and claude.ai only
- [Tibo Sottiaux on supported Codex usage](https://x.com/thsottiaux/status/2090675027670978569)
  — Sign in With ChatGPT through OSS clients is fine; pi named explicitly
- [Using Codex with your ChatGPT plan](https://help.openai.com/en/articles/11369540-using-codex-with-your-chatgpt-plan)
- [pi providers doc](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/providers.md)
  — registering a full `Provider` from an extension

Related: [extensions.md](extensions.md) for the extension and status-key
contracts, [chat.md](chat.md) for how provider-specific block shapes render.
