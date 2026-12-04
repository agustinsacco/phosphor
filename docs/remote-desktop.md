# Remote Desktop

Desktop is a client of an enrolled Host. Start with [remote access](remote-access.md)
for setup, the end-to-end flow and trust boundaries. This contract owns main-process
routing and machine selection. Individual panes keep their own UI contracts.

## Moving lanes

**Move to…** supports This Mac → This Mac (another workspace), This Mac → Host,
Host → This Mac, and Host → Host. Main owns the transfer via `hosts:laneMovePlan`
and `hosts:laneMove`; the sandboxed renderer chooses a destination and presents
the checked plan. Desktop relays one bounded bundle and verifies its hash. Both
Host connections must remain ready in the same incarnation throughout a move.
A connection replacement or permission loss fails closed; an uncertain commit
reports an unconfirmed result instead of resending it.

This Mac imports into pi's cwd-mangled sessions folder. The result names the
folder the lane runs in, a new worktree when the move made one, and main
broadcasts `sessions:changed` for it so the sidebar discovers that worktree.
Main logs each check and move under `lane-move` in the debug log: outcome, mode,
size, time, blockers and the destination, never titles or raw error text. A
temporary bundle it cannot remove is logged and does not change the result.
Attachments brought from a Host live under
`<userData>/lane-attachments/<sessionId>/`, are private, and go to trash with
the lane. Pins, markers and seen state are persisted by main;
artifacts rebuild from the transcript. No live process, provider credential,
routine schedule or terminal is transferred. See [lane semantics](lanes.md#moving-a-lane)
and the [Host calls](remote-protocol.md#lane-snapshot-transfer).

## Desktop Host connections

The transport, proof barrier, lane projection and remote-lane delivery core live
in `libs/host-client/src/`, shared browser-safe source rather than a second client
implementation. `apps/desktop/electron/hosts/` retains compatibility facades and
Desktop-owned account, window and Node-crypto adapters. The proof barrier releases
no ready state or queued data until identity verification succeeds on the same
still-open transport. Authentication error frames preserve close-code recovery;
authentication timeouts and closing sockets cannot publish a late ready state.

Main keeps one authenticated socket per up Host with a bare HTTPS `.ts.net`
origin, up to 32 sockets. It follows account and machine-directory changes.
Sign-out or account change closes sockets and clears remote memory. Down Hosts
retain their last-known lane summaries in memory only. Removing a Host drops
its cache. Endpoint changes close the old socket before opening another.

Client ids live in a separate main-only electron-store, one per account with
at most eight entries. An unknown or revoked client refusal permits one
replacement registration per user per app run. Only sign-out or switching
accounts resets that budget, not a forbidden refusal or a directory refresh.
Grants are cached only until their renewal time. Main verifies each Host's
challenge proof with its enrolled public key before trusting its ready frame. Connections renew grants and send text keepalives.
Transient failures reconnect with bounded backoff. Forbidden access and an
unsupported protocol stop retries; a wrong-machine proof stops until the
machine directory changes. Oversize closes query receipts rather than resend
commands. Other reconnects resend unchanged commands under 60 seconds, then
ask receipt status. Replay waits for queue space in original order, rechecking
that age rule on each retry. New sends answer `not-connected` until replay drains.
A ready frame that grants no capabilities (a [local service](local-service.md)
still starting its lanes) neither replays nor subscribes lane watches: pending
commands wait, within their usual deadlines, and open lanes keep their handles
for the next connection that grants capabilities, so they send normally after
startup without reopening.
Unknown means the action's outcome remains uncertain.
Local `not-sent` results (`too-large`, `too-many-pending`, `not-connected` or
`closed`) never write or queue a command. `not-connected` is transient; callers
may try a fresh action once ready. `closed` means no automatic retry.

`hosts:snapshot` exposes `down`, `no-address`, `connecting`, `ready`, `reconnecting`,
`wrong-machine`, `unsupported` and `signed-out` states. `hosts:changed` is a
250 ms debounced refetch signal. Each snapshot includes an opaque main-owned
`connectionToken` that changes on reconnect or connection replacement, even when
intermediate states are coalesced. Machine reads use it to reject stale replies. Controllers expose only a label, connection
status and whether they are this Desktop, never a client or user id. Repositories,
lane summaries, cursors, the last 50 attention events and open lane streams stay
in memory. Normal viewing writes no transcript to the client's disk. Explicit
HTML exports and [Move to…](lanes.md#moving-a-lane) are exceptions: a move stages
a private temporary bundle on Desktop, deletes it afterwards, and installs a
permanent session file only when This Mac is the destination. Remote lane access
requires `sessions.read` in the Host's authenticated `ready` frame; mutations
also require `sessions.control`.

`hosts:reconnect` re-reads the directory, then replaces one present Host's
connection (logged as reason `requested`). `hosts:traffic` pages main's
memory-only traffic log after a cursor: up to 2000 metadata lines covering Host
frames in both directions, control calls and connection changes, never frame
payloads ([Machines debug log](ui-shell.md#health-check-and-debug-log)). The
log is recorded through an optional connection port that cannot fail a send or
a receive.

`hosts:openLane` returns one opaque `remote-<16 hex>` handle per lane per window,
with at most 64 handles per window. Its workspace key is
`host:<hostId>/lane:<laneId>`, never a local path. Lane-qualified keys keep
different worktrees in the same repository distinct. Opening marks the lane read.
`hosts:createLane`, `hosts:stopLane`, `hosts:resumeLane`, `hosts:takeControl` and
`hosts:markRead` send bounded, validated Host commands. Taking control is always
explicit. Handles are private to their window and disappear on window close,
sign-out, account change or Host removal. Down Hosts retain memory-only views.

Main routes remote `pi:command`, `pi:extensionUiResponse` and
`pi:disposeSession` without consulting the local pi registry. The allowlist is
`libs/host-client/src/lane-ops.ts`, re-exported by the Desktop facade. Receipts become pi responses; controller rejections
name the machine and controller. A `prompt` rejected `lane-stopped` sends
`lane.resume` and, once that is done, the prompt again (`sendToLane`); a failed
resume is the answer. Any other `lane-stopped` rejection tells the user to press
Resume. Unknown outcomes tell the user to check the lane
before retrying. Unanswered commands expire after 60 seconds as unknown, never
as a fresh retry. `lane.create`, `set_model` and `lane.resume` get 180 seconds on
the client to allow for queueing and the longer Host answer window for starting pi,
so a prompt to a stopped lane waits for a slow start instead of reading unknown.
The 60-second resend cutoff still applies.
Local pi routing is unchanged.

Remote snapshots and reset snapshots replace main's in-memory lane projection.
Main sends `resync` on the handle's usual pi event channel. The renderer obtains
state and messages through the existing hydrate path. Until the messages reply,
main holds live pushes and serves the frozen snapshot. After that reply it sends
the snapshot's pending events and UI, open dialogs, then held pushes, in order.
The hold is bounded by the stream event and byte limits; overflow starts a new
resync. Without a messages query it flushes after ten seconds. Live pi events
otherwise pass through unchanged. Reconnect subscriptions carry the last cursor;
a new epoch or reset starts hydration again. Dialog resolution resyncs viewers
without the answered dialog.

Attention publishes `hosts:attention` and a machine-titled OS notification for
lanes not focused in any focused window. Notifications are deduplicated in
bounded memory. Clicking focuses a window and sends `hosts:openLaneRequested`.

An OS notification click targets one window only. In-app cards, attention toasts
and notification clicks share [notice navigation](chat.md#notice-navigation).

`hosts:setFocusedLane` tracks each window's active remote lane, or null for a
local lane. Read counters come from the Host and clear unread across clients.

`IPC_SCOPE` classifies every invoke channel as app-local or machine-scoped.
`electron/ipc/machine-resource-args.ts` declares, for every machine channel, the
arguments that name a local resource: positional paths and handles, named option
fields such as `pi:createSession`'s `workspacePath`, `sessionPath` and `forkFrom`,
and each item of a path array. Each declaration is typed against the channel's
arguments, so a machine channel without one, or a selector its types do not
allow, does not compile. Once the remote routers decline a call, a selected
position holding a `host:` workspace key or a `remote-<16 hex>` handle fails with
“Not available on remote lanes yet.” So does one that is not a string where its
type requires one, a malformed options object or array, or an array over 4096
items. Such a call never falls through to this machine's filesystem or
subprocesses. Nothing else is inspected: file content, terminal input, commit
messages, routine instructions, labels, HTML, configs and settings patches reach
the local handler unchanged. The four `pi:` channels main routes by handle
(`pi:command`, `pi:extensionUiResponse`, `pi:disposeSession`,
`pi:listLiveSessions`) are declared exempt.

### Attention receipt enrichment

Main requests [the lane receipt call](remote-protocol.md#lane-receipt-call) only
for unfocused `finished`, `failed` and `routine-finished` attention. It waits at
most two seconds for enrichment. Missing support, refusal, invalid data or timeout
leaves the plain card. A receipt is used only when its outcome matches the event
and `settledAt` is within 30 seconds of the attention time. A newer attention
event for that lane supersedes a pending publication. Replies from replaced
connections, removed lanes or connections without `sessions.read` are discarded.
Desktop and the browser share one receiver for these rules
(`createAttentionReceiver` in `libs/host-client/src/attention.ts`). The browser
has no focused-lane port, so it waits for the receipt of every such attention;
its worker separately checks visible lanes before [native delivery](web-client.md#notifications).

The Host reports provider-error completions as failed, not finished.
[Lane notices](chat.md#lane-notices) own card contents and fact meanings. Host OS
notification bodies carry facts only, or a fixed status when facts are unavailable;
no answer excerpt is included. This Mac completion notices remain in-app only.

## Machine context and lane creation

Remote creation uses machines announcing `sessions.control` and selects one of
that machine's configured repositories, not a local folder.

The repository + opens that Host's home composer with the repository selected.
Sidebar New under a Host filter uses its last-used available repository, or the
first configured one. There is no New-lane modal. Submitting never waits on the
Host: on the same frame the composer clears, a starting placeholder lane
(`stores/laneCreates.ts`) heads its folder in every lane list. It shows `Starting lane…`
above a quoted prompt excerpt (a filename or attachment count for a file-only send).
The main view switches to it (`LaneCreateView`: the message as it
will sit in the transcript, under the Phosphor loader). The browser routes it as
`/new/<machine>/<create>`. The create, adopt, takeover, Swarm and first prompt run
in the background, the same on Desktop and in the browser; the user can press +
and start more at once, each with its own placeholder, or go anywhere. A create
never takes the screen: only if its placeholder is still on screen when the prompt
is sent, and no page covers it, does it become that lane in place. The lane is
recorded as soon as the Host answers, before it is adopted, so the placeholder row
gives way to the lane's row as soon as the Host snapshot lists it, or lists a new
worktree lane in its folder on a branch it asked for (the Host lists a lane while
`hosts:createLane` is still opening it); the placeholder view stays until the lane
is adopted. The sent text
and attachments stay with the placeholder until the create settles, with their
documents still counted against the draft cap. If the Host made the lane but a
later step failed or went unconfirmed (control, Swarm, the prompt), the text is
added to that lane's composer instead. Every restore appends, a blank line after
whatever the destination draft already holds, and never replaces it. Sign-out
drops the placeholders of every machine but This Mac's service, and the browser's
owner reset drops them all. A failed placeholder stays listed while its machine is
unreadable: on Desktop for This Mac's service, in the browser for any Host.

Isolation follows This Mac's worktree preference and branch-naming rule. Generated
Host branches trim only the slug to fit the 100-character flattened limit; an
oversized prefix fails before sending. Desktop requests `worktree.fresh: true`,
trying the base name once, then retrying only confirmed `branch-exists` refusals
with `-2` through `-5`. Exhaustion shows “Couldn't find a free branch name on <machine>.” on the
placeholder. Unknown outcomes never trigger a branch retry. The Host's new-only guarantee
and older-Host compatibility are in [Creating lanes](host.md#creating-lanes).

A creation that did not succeed crosses IPC as a fixed code, never the Host's text
(`createFailureText` in `libs/host-client/src/lane-ops.ts`). For a Host refusal, a
failed receipt or a frame that was never sent, the composer says the machine
couldn't start the lane; a `too-many-requests` refusal says it is at its lane limit
or too busy. An unknown receipt, a dropped connection, or a request main refuses
before or after sending (missing control capability, an invalid frame, a changed
connection) cannot be known to have failed. A definite failure's placeholder
says why, with **Edit and retry** (the text, attachments and Swarm choice back in
the New lane composer) and **Dismiss**; one the user has left also raises a toast.
An uncertain one never creates again while its outcome is unknown: its
placeholder says “Checking with the Host…” and reads a fresh `hosts:snapshot`
about every 10 seconds for three minutes, since a create can take two. A lane
the Host lists for it is adopted in its place, with the text in its composer and a
notice: “Lane created. Your first message wasn't sent; it's in the composer.” It
matches a worktree lane by a branch the create asked for and the Host did not
refuse as taken. A create that asked for no worktree matches only an in-place
lane, only if that is the one new lane in its folder, and only while it is the one
in-place create there still running or checking. A lane any create is known to
have made is never matched again. After the window the placeholder offers Edit
and retry, noting that if the lane shows up later, it was created; a branched
create retried that way keeps only its matching metadata (branches, lanes seen)
and still holds whatever lane turns up on its branch. In the browser, a
placeholder's URL is replaced, not pushed over, when it becomes its lane.

An unavailable selection stays selected and disabled. Failure never starts a local session instead.

Remote header and pane chips report Connected, Starting, Connecting (first
attempt), Reconnecting or Down. They and the composer's note read one phase
(`hostPhase` in `libs/client-ui/src/stores/hostReadiness.ts`), so a header never
says Connected over a composer that says the machine is not connected. Directory-down Hosts retain
greyed, disabled lanes labelled "last known". While a Host connects or
reconnects, the composer is locked with its draft under a spinner note naming
the machine, and the header holds its control buttons. A ready connection that
grants no capabilities is never usable (`hostReady` in
`libs/client-ui/src/stores/hostReadiness.ts`, the one readiness check for sending,
control and warm-on-open). On This Mac's local socket that is the service's boot
window (`hostStarting`): the composer is locked under "Starting <machine>…" with
the Phosphor loader, the lane is not read-only and offers no control, and nothing
is sent. The window lasts at most the client's lane.resume deadline
(`MACHINE_START_LIMIT_MS`, 180 s): past it the machine reads as not connected, and
the composer's note offers Retry, which reconnects and starts a fresh window. An enrolled Host serves TCP only after its lanes start, so one that
grants nothing reads as not connected. The PWA reaches This Mac over TCP, which
the service opens only after its lanes start: during the same boot it shows the
reconnecting note, or "Machine not connected" once the directory marks the
machine down, with the composer locked either way. A down Host's composer
and panes show "Machine not connected. Wait for reconnection." Both recover
from snapshots without reload.

A connected Host's Machines detail adds On this machine: lanes, skills, routines
and artifacts, only for announced capabilities. Counts that fail to load say
Unavailable, not zero. Links open the machine-filtered page. This Mac's detail has
the same card, over its own lanes, skills, routines and artifacts.

Skills follows the sidebar machine selection and has a switcher for This Mac plus
machines announcing `skills.read`. Remote skills are not edited in place; they can
be shared ([Skill sharing](#skill-sharing)). Machine-wide
skills and model/provider catalogues do not require an open lane. Main validates
results, gates on `skills.read` before and after the call, and rejects replies
from replaced connections or incarnations. Page stores ignore late replies after
selection or connection changes. Remote machines show models and providers on
Skills; This Mac shows them in Settings.

## Remote read panes

Remote Files and Changes require `workspaces.read` in the Host's ready frame.
Files lists tracked and untracked non-ignored paths; a folder outside git lists
through the Host's bounded walk ([Host](host.md#machine-features)). A file list
the Host refuses names why in fixed text: `too-large` reads "Too many files to
list: the Host stops at 20,000." and `internal` reads "The Host couldn't list
this folder."; any other failure reads "Could not read files.", as in the
browser. Host text never reaches the pane. Controllers with
`workspaces.write` and `sessions.control` can edit text, create files and folders,
rename, move, copy and trash entries inside the lane, in This Mac's Files pane.
Saves compare the SHA-256 revision read by the editor; conflicts preserve edits
and offer a reload. Uncertain saves preserve edits and are never retried.
Unsaved edits stay in renderer memory per lane, survive lane switches, and clear
on reload, successful save, lane forget or closing the tab without saving.
Desktop downloads a lane's file through `hosts:fileDownload` on the lane's handle
([Files](files.md#remote-lanes)), so a download keeps going when the window focuses
another lane; progress is pushed on `hosts:fileDownloadProgress`. The browser
serves the same channels in the page, over the same chunk reads, holding each
file in memory up to its smaller caps.
Changes lists the files the lane's tools touched, each with an inline read-only
diff. Binary files and oversized text use placeholders. Remote text uses in-memory
Monaco models, never `phosphor-file://` grants or filesystem watchers; only media
and PDFs stream over a remote grant ([Files](files.md#previews)). Markdown,
HTML and SVG open on a rendered Preview beside their Source, as This Mac's do,
drawn from that text; HTML and SVG render in the artifact sandbox, and a revealed
line opens the Source. They refresh on focused lane summary changes (including
turn end), reconnects and manual refresh. Streamed text does not reload the pane.

Main routes lane-keyed `fs:listFiles`, `fs:readFile`, `git:statusMap`, `git:showFileAt`,
`skills:list` and `skills:readFile` to the read features only when the call
names a `host:` workspace. A call with no workspace, such as the global model catalogue,
stays local even while a remote lane is focused.
Repository-wide `gh:prsForRepo` instead uses an opaque `host:<id>/repo:<repositoryId>`
key and requires ready `workspaces.read`, not an active lane or control. The Host
runs `gh` in its configured repository with its own credentials; the client's
local `gh` is not required. `gh:prSummaries` and `gh:prDetail` route to a Host
when their third argument names it (`host:<hostId>`); without one they stay on
This Mac's `gh`, and the local handler refuses a `host:` machine. The router
lives in `hosts-read-handlers.ts` beside `gh:prsForRepo`. Remote rows reuse the PR beads and safe
links described in [Lanes](lanes.md). The active lane's header joins through its
Host repository id and branch even with its sidebar hidden. Shared visible-repo
polling and manual app refresh do not bypass the Host's 60-second upstream cache;
the details label app-refresh age rather than claiming fresh GitHub data.
The live chat picker keeps the lane's full pi model list through `lane.models`,
requiring `sessions.read`. Stopped lanes do not fall back to a machine catalogue.
Skills requires `skills.read`; without it Skills says "This Host does not offer
skills to this device." and the start and routine model pickers say "This Host
does not offer models to this device.". Remote Skills shows the installed list
and SKILL.md read-only, with no upload, discovery installs or in-place edits.
**Export** keeps a Host skill on this device as `<name>.zip`, laid out as This
Mac's export (`<name>/…`): the client reads the share bundle with
`hosts:skillExport` and hands it to `skills:saveBundle`. Desktop main validates it
with `parseSkillBundle`, zips it (`libs/shared/src/zip-store.ts`) and writes only
where its save dialog says; a browser validates and zips it in the page and
downloads it. The share limits below apply. This Mac's own export stays
`skills:export`, which zips the folder in main with no share limits.

### Skill sharing

A skill's detail has **Share** on every machine's Skills page. It clones the whole
skill folder into another machine's global skills folder (`<agent dir>/skills/<name>`);
the two copies are not linked afterwards. A line under the skill's path says which
other machines already have a global skill of that name, from `pi:commands` for
This Mac and `hosts:skills` for each ready Host. Offline or unreadable machines are
never reported as lacking it. Opening Share reads every machine again, and a
finished copy reads its target again even if the popover has closed. A Host's read
also replaces its Skills page's list, so a copied skill shows there without a
reconnect.

The popover lists This Mac (in Desktop) and each Host announcing `skills.read`.
A Host takes a copy only while ready with `machine.configure`; otherwise its row
says Not connected, links to its settings to enable configuration access, or asks
for a Host update. A copy shows two steps: the read from the source (with file
count and size) and the write on the target. If the target already has the name in
its skills folder, the popover asks before **Replace**, which deletes that folder
and writes the bundle already read. A same-named skill that the target loads from
anywhere else (a package, a settings path, a link) blocks the copy outright,
because replacing the folder would not replace it.

`hosts:skillExport` and `hosts:skillInstall` carry one bounded bundle
(`libs/shared/src/host-protocol-skill-share.ts`: 200 files, 2 MiB per file, 4 MiB
in total, base64) through the renderer, so Desktop and the browser share the flow.
`'local'` is This Mac: export accepts only a folder the last `skills:list` reported,
and install probes pi's global commands without touching the Skills page's
known-folder registry. If pi is missing or does not answer that probe, nothing is
copied. Any other machine is a Host id, routed through
`libs/host-client/src/skill-share.ts`, which gates the read on `skills.read` and
the write on `machine.configure` before and after the call. Bundles never carry
symbolic links, dot folders, `node_modules` or provenance sidecars. Writes stage
in a private folder and rename into place
(`libs/session-runtime/src/skills/share-bundle.ts`), so a target never holds half
a skill. Replace first moves the old folder aside as
`.phosphor-replaced-<name>-<uuid>`. Each install sweeps leftovers more than ten
minutes old by ctime: staging is removed, and an aside folder goes back to
`<name>` if nothing took its place. Otherwise it is deleted. A Host call that times
out or loses its connection is reported as unconfirmed for a write and unreadable
for a read. An offline Host says it is not connected. An unconfirmed write is
never retried. The browser has no
`'local'`.
Unsupported panes retain the not-available state. Remote attachments require a
ready Host with `workspaces.write` and `sessions.control` and the current controller.
The bridge uploads document bytes with fenced begin/chunk/commit receipts before
sending the prompt (`libs/host-client/src/attachments.ts`; Desktop main and the
browser share it). Upload failure or uncertainty never sends the prompt and never resends
a chunk. The committed Host path is the sole attachment-path exception: it appears
in the same `<attached-files>` prompt block as a local document, not in a new UI
surface. Local file paths are never sent to Host pi. See [Host attachments](host.md#attachments)
for limits, quota, storage and cleanup.
The six `fs:` mutation channels route to fenced Host commands, not local I/O
(`libs/host-client/src/write-features.ts`, shared with the browser). A path that is
not a `host:` path is refused in the browser.

Workspace reads resolve through the window's focused open lane. The opaque
workspace key must match that lane, so two worktrees in one repository are not
chosen by repository id alone. Without a focused lane, workspace reads fail closed. Machine-wide skills use
`host:<hostId>/machine` keys and the same read-only projection, without a lane.
File and skill keys contain no Host filesystem root. Main validates params and
parses every feature result with the shared bounded parsers, and rechecks the
connection and capability after each reply. Errors expose only fixed text.

## Remote artifacts

The lane's Artifacts pane requires `artifacts.read` in the Host's ready frame.
Main uses the lane handle, never a session file path, to fetch metadata and each
current-branch version. A call caps total content at 8 MiB and each version at
2 MiB, with at most 1,000 version reads per call. Past either budget it still
loads: each artifact's latest version first, then older versions newest first,
until the budget is spent, chosen from declared sizes before any content call.
Invalid replies, changed connections, revoked capability or a changed
focused lane fail closed. The renderer serializes and coalesces metadata reads per lane, discarding replies
after navigation, detach or connection changes. It refreshes on open, reconnect,
new stream epochs and artifact-tool completion, nested calls included. pi appends
a tool's result after `tool_execution_end`, and only after every sibling in a
parallel batch or script, so a turn that wrote an artifact reads once more at
`turn_end` (or `agent_end`). A chat link to an artifact the copy lacks reads once
more before it says the artifact is missing. Empty replies replace cached
artifacts. The top-bar entry remains visible for a ready Host with
`artifacts.read` even when the lane has no artifacts yet.

The global Artifacts library includes local artifacts and artifacts from ready
Hosts announcing `artifacts.read`, tagged with the machine label. Remote library
keys name opaque lane/slug resources, not Host session ids or filesystem paths.
A failing machine is absent from the listing; local rows and other machines still load.
Stored remote rows open read-only in the library; live rows can open their lane.
The ordinary Host wire listing excludes removed lanes because no admitted lane authorizes their read. **This Mac in service mode** uses the owner’s catalog library instead: `artifact.list` and `artifact.read` address `<laneId>/<slug>` or, for a retained artifact with no lane, `<sessionId>/<slug>` with `sessionDeleted`. The latter can open its saved versions but has no lane to open. Live-lane rows take priority, newest first within each group; the listing caps are 2,000 artifacts and 4 MiB of metadata. Rows omitted from the list are not deleted. An unavailable service never substitutes the old Desktop library. Host indexes and blobs stay on
the Host; Desktop holds remote contents in memory only.

On Desktop HTML staging remains local through `phosphor-artifact://`. Its sandbox
never uses `allow-same-origin`, and its policy grants no network access. The
[browser's artifact viewer](web-client.md#artifacts) offers the same version diff,
source download and controlled Write in Files; a phone uses a single-column line
diff and an overflow action sheet. Browser HTML/SVG previews stay static and
sandboxed, and PDF export is absent because the browser lacks the artifact origin.

## Add a machine

Machines > Add a machine guides Before you start → Install → Online → Providers.
Desktop does not install over SSH or suggest Tailscale peers.

**Before you start** checks the signed-in Phosphor account and reads local
Tailscale readiness. It states what the new machine needs: Tailscale signed in on
your tailnet, and pi; the install command does the rest. Both computers need
MagicDNS and HTTPS certificates enabled.
Checks are read-only. Fixed recovery guidance and Check again help with failures;
if the CLI is unavailable, verify Tailscale manually and continue.

Main runs only `tailscale status --json`, without a shell, with a five-second
deadline, forced termination and 1 MiB output limit. A packaged app inherits
launchd's minimal PATH, so main looks for the executable in the inherited PATH,
the login-shell PATH and fixed install locations (on macOS the Tailscale.app
bundle, `/usr/local/bin` and `/opt/homebrew/bin`). It runs only an absolute path
to an existing, executable regular file. Not found reads as not installed; a
found file that fails to start reads as a failed check. Only a fixed readiness
code reaches the renderer, never peer names, addresses, keys, identities or
command output. There is no peer discovery preference or suggestion list.

**Install** shows a copyable command to run in a terminal on the other machine:

```sh
curl -fsSL https://github.com/agustinsacco/Phosphor/releases/download/host-latest/install.sh | sh && export PATH="$HOME/.local/bin:$PATH" && phosphor setup
```

The export makes `phosphor` available in that terminal. The installer adds a
marked PATH block for future supported shell sessions; set
`PHOSPHOR_NO_MODIFY_PATH=1` in its environment to opt out. See
[Host installation](host.md#install-from-a-release) for startup-file safety and
[guided setup](host.md#setup) for resumable config, enrollment, service and
Tailscale setup. No repository is required to bring the machine online.

Choose **I have a code**, enter the code printed by setup, compare the displayed
fingerprint with the Host's terminal and approve with an editable machine label.
Codes expire after ten minutes. Approval enrolls the machine; it is not an
execution grant.

**Online** follows the enrolled directory entry and the live connection through
one reachability rule (`machineReachability`), shared with the machine page and
the sidebar. Enrollment alone does not prove reachability. The rule checks, in
order: a Host never seen offers `phosphor setup`; a silent Host (no heartbeat
for 90 s) offers `phosphor service restart`; a Host with no published endpoint
reads "enrolled but not reachable" with `phosphor setup` on a Mac and
`sudo tailscale set --operator=$USER && phosphor setup` on Linux, or names
Tailscale stopped or missing when the Host reported so. With an endpoint, an
`unsupported` connection asks for `phosphor update`, `wrong-machine` is an
identity mismatch (remove and add again), a refused grant says access was
refused, and any other unready connection is Connecting… or, once settled, Not
reachable from this computer (check Tailscale here and the tailnet), never a
restart. Only a ready connection advances to Providers, after a short pause.
Further recovery stays in the collapsed Stuck? disclosure.

**Providers** shows the Host's Claude Code readiness row and its providers in
Settings → Accounts' rows and words (Signed in, Not signed in, Could not verify).
A Host that reports no Claude Code check lists its Claude Code provider row instead.
A missing Claude Code points at Settings → Extensions → Claude Code, or at
`phosphor setup` on a Host whose Settings this client cannot open. **Provider
settings** closes the dialog and opens Settings → Accounts on the Host, where Sign
in runs; a Host too old for that shows `phosphor providers login PROVIDER` instead.
Check readiness again re-reads both, and Open machine shows the machine page.
Provider credentials stay on the Host.
In a terminal, guided `phosphor setup` offers to install Claude Code and the
Claude provider and runs `claude` login when signed out
([host.md](host.md#setup)).

`hosts:claude` reads the Host's `machine.claude` call under the same permission
as `machine.providers`: `{ provider: ok|missing|outdated, cli: ok|missing,
auth: ok|signed-out|unknown }`, validated by the strict shared
`parseMachineClaude`. The Claude Code row then names the missing part and its fix. A
Host older than the call refuses it; main returns null and the row keeps the
single Claude status.

`hosts:claudeUsage <hostId> [laneId] [force]` reads `machine.claudeUsage` the same
way and validates it with `parseMachineClaudeUsage`; null means unavailable or an
older Host. A remote Claude lane's context popover shows it as that lane's plan
usage on the Host ([chat.md](chat.md#what-the-context-meters-popover-shows)).

`hosts:telemetry <hostId>` reads the Host's `machine.telemetry` sample and
validates it with `parseMachineTelemetry`; null means unreachable, refused or an
older Host. It is a machine-scoped read with no resource argument, so the same
call reaches This Mac's service and an enrolled machine alike, and the browser
bridge maps it without a lane. The client's telemetry store reads it every two
seconds and only while a panel is watching that Host and the tab is visible — one
request at a time per Host, shared by every viewer — and a new connection starts a
new series rather than a rate across it
(`libs/client-ui/src/stores/telemetry.ts`). A connection that cannot make the
read — not ready, or no `skills.read` — says the machine cannot be read rather
than showing zeros.

Terminal capability, controller input, reconnects and privacy are owned by
[terminal.md](terminal.md#host-terminals). Native release resources and wire bounds
are owned by [host.md](host.md#host-terminals).

## Sidebar machine selection

The sidebar machine menu is available whenever remote access is signed in,
even before a Host is enrolled. This Mac is the default when a window opens and survives hiding the sidebar;
selection is not persisted. Add machine opens the existing Machines add flow.
All machines lists local repository groups first, followed by labelled Hosts.

Connected Hosts show repository-grouped lanes, newest first within each folder
(a lane you just created is at the top, as a new local session is) until you
reorder them: a mouse drag, Move up / Move down or Alt+↑ / Alt+↓, through the
same `SessionList` as local rows (on a phone, the row's long-press menu). The order is this device's, kept in `sessionOrder`
under `host:<id>/lane:<laneId>`; Pinned reorders within itself. Rows show running, new and needs-you
signals from their existing summaries (`working`, `attention > read`, and
`needs-input` or `failed`). Local activity uses streaming chat state, unseen
session markers/unread counts, pending extension dialogs and chat errors.
The button summarizes only machines other than the selected one.

Reconnecting uses an amber pulsing status dot, and the sidebar says
"Connecting…" for a Host that is connecting, reconnecting or not yet in the
first Host snapshot, never "Not reachable"; while that first snapshot loads, This
Mac's group skeletons (`SidebarPrimitives`) stand under it, there and on the phone's
Lanes page. Down machines show a grey dot,
the directory's last-seen age, and last-known groups with disabled lane and
creation actions. A Host that is enrolled but not yet connected shows the
reachability rule's short phrase (for example "Not reachable yet" or "Never
connected") in blue with an explicit empty state, never a bare "Setting up". A connected
Host with an empty repository shows “No lanes yet” and its capability-gated +. A
ready Host with no folders shows “No folders yet” and, with `workspaces.write`,
an Add folder on MACHINE… button that opens the Host folder browser.
A Host's folders are listed in the Host's folder order: the config's, or on a
local service, `folders.json`'s. Each current folder's
Workspace options menu takes This Mac's order: Select all lanes, Select merged
lanes and Collapse lanes, then Move up, Move down, Remove from MACHINE and Add
folder on MACHINE… (`RemoteFolderMenuRows`). A folder's collapse persists in the sidebar's one
`collapsedWorkspaces` pref (key `host:<id>/repo:<repositoryId>`), as This Mac's
groups do. The folder group (`RemoteRepositoryGroup`, on the shared `LaneGroup`) and the
Host's list (`RemoteHostLanes`, pinned lanes first) are the same components the
web client's Lanes page renders ([web client](web-client.md#one-lane-row-list-and-menu)). A move
sends the whole new order (`hosts:orderRepositories`), so every client sees it
once the Host republishes its repositories; an older Host's refusal is a toast
that says to update it. A move is disabled at either end and without
`workspaces.write`.
Remote actions retain the fixed reconnection/unavailable hints and main's
capability, readiness and stale-connection checks. Creating a remote lane never
falls back to local creation.

The home composer follows the sidebar machine selection (All machines uses This
Mac). A picker override lasts until the next sidebar selection change. This target
is window-local renderer state, never persisted. Host-targeted folder, model and
thinking chips use that machine's repositories and model catalogue.
The branch choice follows the isolation rule above. The model prefers the last
usable choice on that Host, then the Host pi's own usable default (the
`defaults` its `machine.models` answer carries), then a usable Desktop default
(This Mac's pi settings), then the first model of the first signed-in provider,
then the first other usable model. A default the Host's catalogue lacks or blocks
falls through. The browser applies the same order without the Desktop default
(`features/machines/remoteModel.ts`). The thinking level follows the same order,
clamped to the model. The effective choice is visible, and the chip's tooltip
names the rule that chose it.

Host lanes start from the same composer as This Mac (`features/home/StartComposer.tsx`):
the machine, repository and isolation row above a two-row input, **Start lane**,
a hints line and one note line. `useLocalStart` and the Host target in
`RemoteStartView` supply only what differs. On a Host, `@` lists the chosen
repository's files through `hosts:repositoryFiles` (with `workspaces.read`).
The repository picker wears This Mac's folder chip (`workspaces/folderChip.tsx`).
`/` lists pi's commands for that repository as This Mac's does for its folder:
one `usePiCommandsStore` slot per machine folder, loaded on the first `/`
(`pi:commands` on This Mac, `hosts:commands` → the Host's `machine.commands
{repositoryId}` under `skills.read`), so a project's skills, prompts and
extensions are offered before the first prompt. A Host without `skills.read`, or
without a repository chosen, offers no `/`. Inside a Host lane `/` lists the
lane's own commands. The Host has no context-file preference before a lane
exists, so a new Host lane offers no Rules readout. The Swarm switch records its choice on the draft,
as on This Mac. After `hosts:createLane` the client turns Swarm on in the new
lane (`get_commands`, then `/phosphor-swarm on`) before it sends the first
prompt. If the Host's pi lacks pi-subagents or refuses, the lane exists but gets
no first message, and its text waits in that lane's composer with a warning.

One rule decides which Host models can be picked, for the new-lane picker and
for a Host lane's model menu alike (`hostModelUnavailability`). Both list what
pi reports available on that machine; the new-lane picker reads it through
`hosts:models`, a lane through its own pi. A model is disabled, with the reason,
when the Host's sign-in check (`hosts:providers`) reports its provider signed
out ("Sign in to Anthropic on bee1"), or when it is a bare Bedrock id that needs
an inference profile. A provider the check does not cover, such as an API key
in the Host's environment, stays usable because pi listed it.

Thinking is remembered per Host in this window, capped at 64 Hosts. Sign-out or
remote disable clears it, and restart resets it; it never writes agent settings.
Without a remembered choice it starts from the Host pi's default thinking level,
then (on Desktop) This Mac's valid default, or `off` when neither is set, clamped
to the selected model's supported levels. Saving the Host's machine-wide default
model or thinking level in its Agent settings updates what the next new lane
starts on, without another catalogue read.
A successful thinking change in a live Host lane updates that Host's remembered
choice.

Remote row actions, title precedence, pins, markers and delete confirmations are
owned by [Lanes](lanes.md#remote-lanes). Error remedies are the same set as This
Mac's: Sign in on the machine opens Settings → Accounts for that Host, a shell fix
(`aws sso login`) runs in the lane's terminal on the Host (for its controller), and
never in a local terminal. A ready Host without a usable signed-in model offers
Sign in on that machine in the start composer, to the same Settings → Accounts,
distinct from a disconnected refusal. Retry appears only
for the last confirmed failed turn while idle and controlled, on every machine.

Skills, Routines and Artifacts follow the sidebar machine. A page picker overrides
that selection until the next sidebar change. All machines defaults Skills and
Routines to This Mac, while Artifacts shows every machine. A down or incapable
selected Host shows its refusal, not local data. Page targets stay in this window
and are never persisted. In-lane panes still belong to their lane.

Folder browse/add/remove is owned by [remote workspace context](ui-shell.md#remote-workspace-context)
and [Host repository management](host.md#repository-management-and-lane-deletion).

## Machine settings and provider sign-in

**Settings → Configure → \<Host\>** and **Machines → a Host → Settings** configure that
execution machine, not This Mac. Settings opens on the Host of the active Host lane
(or an open Machines detail, or the Host chosen in the switcher), and Configure still
offers This Mac.
The separate Overview keeps reachability, readiness, reconnect and diagnostics.
The [settings contract](settings.md#host-machine-settings) owns the sections,
review steps, scope, drafts and application timing. Desktop (and the browser, see
[web client](web-client.md#configuration-access-and-lane-deletion)) asks separately
for signed configuration access; for an old Host, the Providers card shows the
`phosphor providers login` command instead.
No remote failure mounts a local editor, synchronizes auth or queues a write.

`libs/host-client/src/settings.ts`, shared with the browser, validates the requested
section/folder, projects only reviewed fields, and refuses late results from a
disconnected or replaced connection. Configuration-capability changes invalidate
renderer read generations. Drafts retain non-secret edits per Host/folder; stale
revisions cannot be saved. Unconfirmed writes and account moves are not
automatically retried.

The Host runs supported fixed CLI sign-in paths in an owner-private terminal.
Settings programs require `machine.configure`, `terminal` and `sessions.control`,
rechecked before execution and throughout private terminal access. Input is
sequenced and never replayed after uncertainty. Login content, callback URLs and
credentials never enter the control plane or metadata traffic log. The UI follows
the CLI's browser/code instructions, including any Host-local loopback requirement.

Configuration auth exits reach Desktop only after authoritative verification and
account registration, not merely the CLI's printed success. Status is re-read on
completion. Configuration programs have a fifteen-minute bound and are stopped
when their admitted connection or configuration authority is lost; regranting
access does not revive them. Desktop drops their private handles and pending input
on authority loss. Cleanup kill remains allowed.

Provider sign-in from Settings → Accounts needs `terminal` plus `sessions.control`, with one
PTY per provider and two per Host. Its existing ten-disconnected-minute grace is
preserved. See [provider login](host.md#providers-login).

## Remote lane surface isolation

The lane artifact pane reads only its explicit session id. A failed read says
so and offers Retry. An empty Host reply clears that lane's cached artifacts;
switching back restores the Mac lane's own artifacts, not a global selection.
Write into workspace and open in Files writes a remote artifact into its lane on
the Host, as This Mac's does: it reads the file's revision first, so it replaces
only what it read (or creates a new file), then opens it in that lane's Files.
Like the lane's Files editing, it needs the Host's file editing and this window
holding the lane; otherwise the button is disabled and its tooltip names why. A
refusal from the Host is a toast. On Desktop Save and PDF export explicitly target
This Mac; the browser downloads the source and offers no PDF export. The top-bar
artifact count belongs to the active lane.

Remote slash commands come from the lane, and file mentions search its Host file
list. Thinking levels derive from the lane model. The Rules · MCP readout shows the
lane's own context sources read-only ([chat.md](chat.md#context-files)); the
Swarm switch works as on This Mac, against the lane's own status. For the lane's
controller, `!cmd` runs in the Host's shell and a queued message's ✕ drains and
re-queues on the Host. A `!cmd` still running at the Host's command deadline
shows as unconfirmed rather than failed, keeps its Stop, and its output arrives
with the lane's next snapshot; other viewers see the command only then. Rewind
and fork are refused
with the fixed unavailable hint. The top bar's Session options work on a Host
lane for its controller (compaction, auto-retry, queue modes). Other viewers see
a mode change on their next lane snapshot. pi reports no auto-retry state, so
that toggle shows what this window last set, not the Host's value. pi saves each
option as its default on the machine it runs on, so a change also applies to
that Host's later lanes, as a model or thinking change does. Export HTML needs
no lane control, only a grant with `sessions.control`: the Host exports and this
device saves the file ([chat](chat.md)). The Subagents button and pane work as on
This Mac. Inspection, which repeats every 5 seconds while a run is active, is
the `lane.subagentInspect` call and the Coordination log is
`lane.subagentHistory` ([remote protocol](remote-protocol.md)): `sessions.read`
calls with no fence, so reading never takes control. Stop run, Steer… and Save
snapshot are extension-command prompts, fenced lane ops like the composer's, so
only the controller is offered them; anyone else sees "Take control first."
Continue waits for the remote receipt and echo;
it never inserts an optimistic duplicate. Error cards do not inspect This Mac's
AWS profile. Lane and machine switches reset visible selections or show loading
or refusal while the new target loads.

## Machine repository browsing and remote file targets

With a Host selected and no lane open, Files lists that machine's configured
repositories and previews their files read-only. `hosts:repositoryFiles` and
`hosts:repositoryFile` require ready `workspaces.read`, a configured repository
id, and the same connection and generation before and after each read. They
never fall back to This Mac. File wire reads name exactly one lane or repository;
writes remain controller-only and lane-scoped.

Remote file trees use the local explorer's row and icon toolbar components.
Empty trees say "No files yet"; Changes has its own empty state. A failed git
status does not hide files, including in non-git configured folders. Tree views
refuse more than 50,000 derived nodes or more than 64 nested components rather
than silently truncating the tree. Remote content and editor state stay in memory.
File models and workspace keys include the lane identity, not just its repository.
Switching targets resets previews and cancels stale reads. Machine browse state
is reset on a machine switch.

Tool path chips and markdown links carry their originating chat session through
`SessionFileTarget`. An absolute Host path opens only when it is inside that
lane's cwd; a relative path must pass the Host path grammar. Finder and chat
links share the same remote open/reveal API, including line jumps. Host-namespaced
reads never fall back to the Mac filesystem. A remote link without its originating
session fails closed. Explicit local catalogue reads stay local, independent of
which lane is focused.

The Host owns lane naming and lifecycle; see [Host lifecycle](host.md#remote-lane-names-and-lifecycle).

Host-generated names change the lane title, not its branch. The branch a lane
row and the top bar show follows the lane's folder after every run
([Host lifecycle](host.md#remote-lane-names-and-lifecycle)).
[Host naming](host.md#remote-lane-names-and-lifecycle) owns package resolution and diagnostics.

Desktop retains full model metadata per open lane in memory. Without it, a
stopped lane's chip shows its last reported model id, never another lane's model
name. Release control uses `hosts:releaseControl` and the fenced `control.release`
operation. [HL1 and HL2](known-issues.md#host-lanes) describe current persistence defects.

Folder browse/add/remove and lane delete use typed main IPC and Host receipts.
Folder selection is confined to the Host user's home; no client chooses an
executable or environment. Add/remove can be disabled by Host config. At least
one configured folder must remain. Lane deletion stops the Host process, trashes
the transcript on the Host and optionally removes an unshared worktree and a
proven-merged branch. These actions never delete This Mac's files. See
[host.md](host.md#repository-management-and-lane-deletion) for the bounds and
partial-failure policy.

Directory heartbeat changes do not replace a connecting socket. Main logs fixed
replacement reasons (removed, down, endpoint, identity); connection closure logs
its numeric close code. No prompt, title, file content or folder path is logged
by these operations.
