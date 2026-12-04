# 03 — App Shell, Workspaces, Panes

## Window & chrome

- Frameless everywhere: `hiddenInset` traffic lights on macOS, a theme-matched
  `titleBarOverlay` for the Linux window buttons. **There is no
  application menu**, so every command reaches you through the top bar, the
  command palette or a key binding. Chromium's zoom accelerators are
  re-implemented by hand in `useGlobalShortcuts.ts`.
- **The window reopens where you left it.** Desktop saves its size, position
  and maximized state to `<userData>/window-state.json` shortly after a move or
  resize and on close (`electron/window-state.ts`). A fully visible position is
  kept, including across displays. After a display is disconnected, the window
  is fitted to a remaining display. Full screen is not restored. On Wayland the
  compositor picks the position; Desktop only requests the saved size and maximized state.
- **The window never scrolls.** `<body>` is `position: relative; overflow: clip`
  and `<html>` is `overflow: hidden`, in `styles/index.css`. With only
  `overflow: hidden`, focus and `scrollIntoView` still scrolled the viewport
  whenever anything hung below the window (a popup before it was placed, a menu,
  a portal): the whole app moved up, the top bar went off-screen and a blank strip
  stayed below until a reload. Scrolling belongs to panes, never the page.
  `e2e/window-scroll.spec.ts` pins it. A menu that could hang below the window uses the
  shared anchored `PopupMenu` (`escapeContainer`), which flips and caps its height
  to fit; the branch menu in the home composer is one. The phone and browser shells are
  `position: fixed` and follow the visual viewport, so the clip does not touch them.
- Window title: `<project> — Phosphor`, or `<repo> (<branch>) — Phosphor` for
  a worktree; plain `Phosphor` before a workspace is open. The session name is
  deliberately absent: the OS title names the folder, and the session already
  owns the top bar and the sidebar row.
- Global shortcuts: Cmd/Ctrl+N home screen (clears the active session; folder
  and first prompt are chosen there), Cmd/Ctrl+P fuzzy file finder, Cmd/Ctrl+F
  find and Cmd/Ctrl+Shift+F search in files ([Find](#pane-system)), Cmd/Ctrl+,
  settings, Cmd/Ctrl+backtick terminal pane, Cmd/Ctrl+Shift+E files pane,
  Cmd/Ctrl+Shift+G changes pane, Cmd/Ctrl+B sidebar, Cmd/Ctrl+/ the shortcut
  list, Cmd/Ctrl+plus / minus / 0 UI scale. Punctuation bindings match on
  `event.code`, so shifted and non-US layouts still hit them. The full sheet,
  including the chords inherited from Claude Code (Esc Esc rewind, ↑/↓ prompt
  history, Tab/Shift+Tab, Ctrl+O verbose output), is Settings → Keybindings.

**Shortcut scope:** New, Find, Files and Changes work from the composer.
Go to file also works from the editor and ordinary text fields; Ctrl+P remains
shell history in terminals. Shortcuts also work on remote lanes: Go to file lists
and opens only the lane's Host files, including line/column jumps. On Host home
(no lane open), Go to file reports “Not available on remote lanes yet.”; it
never indexes This Mac's home workspace. With no folder open, neither ⌘P nor
the palette offers Go to file. Search in files works from any focus, the editor included; on a remote lane it opens Files
and reports “Not available on remote lanes yet.” without starting a local search.
F6 moves between the composer and pane controls, including remote lane panes
and the Host-home repository selector; in a fullscreen pane it focuses Exit
fullscreen. Dialogs block app navigation (not zoom). IME/AltGr and editor-owned letter chords are never read as app commands. Bindings belong to
the app document, not to artifact iframe contents.

### Top bar

One **full-width bar** (`libs/client-ui/src/app/TopBar.tsx`) above the sidebar, chat and
pane columns. Every lane, in-app or Host, reads left to right: sidebar toggle,
the machine chip ("This Mac", or "Studio · Connected" for a Host lane), the
branch slot ([worktrees.md](worktrees.md)), session title, the compact
[PR status button and Slack thread links](lanes.md#active-lane-header), the
lane's Session options (⋮), then the pane switches (terminal, files, changes,
artifacts, subagents) and, at the right end, the machine button and the
notification bell. The ⋮ rides with the title because every item it holds
describes that lane; the right end of the bar is the machine's, and is there on
the home screen as well. The title truncates first; the branch name truncates
at its own cap; the machine chip never wraps. The terminal switch carries a
tab count and a running-process dot; the artifacts switch appears once the
session has an artifact, with a count and an unseen dot.

The bar names no project (the sidebar's group does) and shows no Swarm badge
(the composer's switch is the one place). Changing folder is a new-session
choice: the home composer's folder chip offers it, "No folder" included, and the
sidebar's workspace switcher opens a recent or new folder.

The branch slot is the native branch control for an in-app lane and for a lane
on This Mac's ready local service
(`features/worktrees/HostLaneBranchControl.tsx`). Any other Host lane, every
lane in a browser, and a service lane while it reconnects show the same chip
read-only: `wt` for a worktree and the branch, from the Host's lane summary,
which follows the lane folder after every run. The wide browser's lane header
reads the same way after its Back button: machine chip, branch, title, PR
links.

Everything between the toggle and the **right end** is **session-only**, the
Files button on Host home excepted. The right end — the machine button and the
bell — belongs to the window, so it is there on the home screen too, where the
bar otherwise keeps its height and renders nothing else: that screen puts the
same folder and branch controls above its composer, where choosing them is the
point. Two folder chips on one screen is two answers to one question.

### Machine telemetry

The bell's neighbour (`features/telemetry/HostTelemetryButton.tsx`) is the bar's
one global button: the machine, not the lane, so it stays put on the home screen.
It carries this Host's CPU while the sample behind it is fresh, and opens the
machine popover — one scroll, no tabs: the machine switcher, CPU / memory /
Phosphor / lane counts, a braille CPU-and-memory graph over `1m`, `5m` or `1h`,
one bar per core, memory with cache, swap and the volume, then Phosphor's own
processes by kind (`4 pi · 2 mcp · 1 host`) each with its resident set and its
share of CPU. Lane counts lead with what a person can act on, so `needs input`
and `failed` are the amber ones.

It draws the polled store (`stores/telemetry`), which asks `hosts:telemetry`
every two seconds only while the popover is open and the tab is visible; a button
sitting in the bar costs no reads, and the range control never re-reads. A stat
the machine would not give shows as `—` with its reason — the volume that timed
out, the census `ps` would not answer — rather than a zero, and a connection that
cannot make the read at all says so instead of drawing an empty panel. There is
no button where there is no Host to ask: while Desktop runs This Mac's lanes
in-app it has no Host connection to sample, so the slot is empty.

It is the **only** element allowed in the strip the OS draws window controls
in, and so the only call site of `.titlebar-inset-end` / `.titlebar-inset-start`.
Those insets are `100vw`-relative and only correct on an element that spans the
window. Columns must not grow their own title bars.

## Startup

A full-window loading screen uses the saved appearance from the first paint,
then stays up while fonts, preferences, pi health, the previous
workspace/session transcript and the visible sidebar's first scan settle. The
shell mounts hidden beneath it so discovery finishes without skeletons or
stray shortcuts. Readiness dismisses it; there is no minimum display time.
A startup failure offers retry; a failed restore can be skipped. Missing pi or
no open folder never replaces the shell: it mounts as usual, so Machines, Host
lanes and Settings stay reachable, and only This Mac's home waits on setup
(`useLocalSetup`, below). The model catalogue preloads in the background without holding the
screen.

## Left sidebar (Claude Desktop style)

The sidebar's top rows and footer are shared with the browser's navigation
([web client](web-client.md#shared-pages-and-responsive-shells)).
`features/sessions/SidebarNavigation.tsx` renders New, the global page links
(Artifacts, Skills, Routines, Machines, Brain) and the machine scope; New goes through
`useNavigation()` with the Host in scope, which on Desktop opens that Host's
composer, or home under This Mac and All machines. `SidebarFooter` renders the
update rows (`UpdatesFooter`, [updates.md](updates.md#surfaces)) and the account footer,
whose Settings gear and menu entry call `navigate({ to: 'page', page: 'settings' })`;
Desktop maps that to the Settings dialog. The shell supplies only what a page
link does (Desktop toggles the page; Machines opens its list) and where a chosen
scope goes (Desktop: `useRemoteLanesStore.filter`).

[Brain](brain.md) is below Machines, and only while Brain is on in Settings. Its
page is Desktop-local; a browser gets an unavailable page, never another
machine's memory.

Signed-in windows show a lane scope control beneath the main navigation
(`MachineSwitcher`, the only machine-scope control on either client): a
divider, a “Lanes on” caption and a bordered field with the selected machine's
status dot, name and state in words (“Idle”, “2 running”, reachability). It is
a picker, not a nav row, so it never uses the Machines page icon. Opening it
asks for the machine directory if this run has not loaded it, and its header
reads “Loading…” until the list arrives. Each row is one line: the machine's
mark, its name, and its state right-aligned where the closed field puts it, so
the list and the field agree. The list has no fixed size, so its box is the
anchored `PopupMenu` (`escapeContainer`), like the branch menu in the home
composer: it caps at the room the window has left under the
field and opens above when that room runs out. A box that only asked for
`max-h-[70vh]` put its last rows under the window's bottom edge, **All
machines** and `+ Add machine` first, with nothing to say the list went on.
Those two rows are pinned below the scroll: the open box is a column of a header
that stays, the machine list that scrolls, and a footer that stays. The list can
run out of room; the way out of the menu cannot.
`MachineScopeMenu.tsx` owns the list; the marks and the state words it shares
with the rest of the UI live in `machineIdentity.tsx`. The local
machine is named in its platform's word everywhere in the UI: **This Mac** on
macOS and **This computer** on Linux (`localMachineLabel`,
`lib/localMachine.ts`); these docs call it This Mac. Each window
starts on **This Mac**, and selection stays in memory only, including while the
sidebar is hidden. Signing out or removing the selected machine resets the
selection to This Mac. Activity on the machines not shown sits on the
**Machines** nav row as visible counts (running, new, needs you); All machines
has no “elsewhere” activity. Nothing here is hover-only, and on a coarse pointer
the field is at least 44px tall, so it holds up on touch screens.
The menu supports arrow keys, Enter, Escape with focus return, and outside-click
dismissal. Add machine opens Machines with the existing add dialog.

A machine whose words name lanes — “2 running · 1 needs you” — can open them.
Its row gets a chevron on the right edge; a click on it, or →, lists up to three
of those lanes (`RUNNING_VISIBLE`), needs-you first, each with its title, what it
asks if it asks anything, and its age on the right. Choosing a lane opens it and
closes the menu. The `+N more` row at the end of the list chooses that machine,
because the rest of its lanes are that machine's own list. A machine with nothing
running gets no chevron and no rows: zero renders nothing, as the counts already
do. A Host still connecting gets neither, because it says `Connecting…` or **Host
offline** instead of counts and keeps the stale lane list it still holds to
itself. This Mac's rows come from what this window is watching, so a lane that
crashed while it reported itself streaming is one **failed** row, not two counts.
The counts on a machine's row and the rows under it are the same list:
`runningLanes.ts` splits it the way `machineIdentity.tsx` counts it, so a number
beside a machine and the lanes it opens cannot disagree. The disclosure is a
second control beside the row, never inside it: the row is a `<button>`, and a
nested button is invalid HTML.

This Mac keeps the local workspace groups unchanged. Hosts use the same group
header, lane row, indicator and subtitle primitives, grouped by configured
repository. Search commits on Enter; the group menu collapses lanes; + preselects
that repository for remote creation.

Host + opens the home composer with that repository selected. Sidebar New under
a Host filter uses its last-used available repository, otherwise the first.
There is no New-lane modal; see [remote creation](remote-desktop.md#machine-context-and-lane-creation).

Empty repositories show “No lanes yet”. All machines puts local groups first, then machine-labelled Host groups.
Signed-out windows have no machine switcher or remote groups.

- **Workspace switcher** at top: current workspace plus a dropdown of recents;
  "Open Folder…" via the native picker.
- **A workspace is identified by its REAL path.** One folder reachable through
  a symlink — a linked checkout, a synced folder, a relocated data directory —
  is two path strings, and the sidebar keys groups by string, so it showed two
  headers for one folder, each listing the SAME lanes (pi derives its session
  directory from the resolved cwd, so both scanned it). Main therefore resolves
  a path at **every** point one enters (`realPathOrNull`, `apps/desktop/electron/store.ts`),
  and the renderer never sees an unresolved one — it has no filesystem and
  could not collapse them itself. All five matter:
  - the folder picker, so opening through a symlink cannot mint a spelling;
  - `recordWorkspace`, which stores resolved and drops **every** other entry
    for that folder — rewriting just the first match left the rest behind and
    could persist one path twice, which no de-duplication on read can undo;
  - `getPrefs`, which answers recents, `lastWorkspacePath` **and**
    `collapsedWorkspaces` under their resolved paths. Recents so Settings can
    tell a sandbox from an ordinary recent by string; the resume target
    because `openWorkspace` compares recents by exact string, and a stored
    spelling from an older build opened a second in-memory group for the whole
    launch; the collapse list because the sidebar looks a group's state up by
    its resolved key, and a choice stored under the other spelling was simply
    never consulted;
  - **session spawn**, which is the one that bites last: a live session's
    `workspacePath` is unioned into the sidebar's group list, so a session
    started under the other spelling put a second group back after recents
    had already been cleaned;
  - and the renderer's `createSession`, which must record the path **main
    answered with**, not the one it asked for. That entry is what
    `useActiveWorkspace` and the group list read, so keeping the request
    would undo the spawn-time resolution the moment it arrived.
- `resolveSandboxFolder` compares real paths for the same reason; a lexical
  compare refused a sandbox's own real path and silently disabled Delete and
  Rename for it.
- **A sandbox operation covers the folder's whole SUBTREE, never just the
  folder.** A sandbox that is a git repo has lanes under it, and a lane is its
  own cwd: its live session's `workspacePath` is a descendant of the sandbox,
  and its transcripts sit in their own directory named after the mangled lane
  path. An exact path compare therefore let a live lane through both the rename
  and the delete guard, and the transcript move covered only the root — so
  renaming a sandbox moved the folder out from under a running pi and orphaned
  every lane chat at once. Containment is `isWithinFolder` (`libs/shared/src/paths.ts`,
  shared because main guards on it and the renderer picks the chats to close
  with it), and the cwd list is `sandboxCwds` (`libs/session-runtime/src/sandboxes/folders.ts`). That
  list is enumerated from DISK rather than by prefix-matching pi's mangled
  directory names: the mangling joins segments with `-` and folder names
  contain `-`, so `games` and `games-2` produce names one of which is a prefix
  of the other, and nothing can un-mangle them back apart.
- **A session's recorded cwd is a hint; the directory it was found in is the
  authority.** Each session file freezes the cwd pi ran in, and nothing
  rewrites history when the folder later moves — so renaming a sandbox moved
  its transcripts (they are still found) while every file inside kept naming
  the old folder, and the sidebar hands that value straight to `createSession`.
  Opening such a row spawned pi in a deleted directory, and the copied debug
  block named a Claude transcript that had moved. `listSessions`
  (`apps/desktop/electron/pi/session-scanner.ts`) therefore substitutes the folder it
  scanned whenever the recorded one is **gone** or is a second spelling of the
  same folder, and leaves it alone when it names a different folder that still
  exists — both are real, and guessing would be worse than reporting. This is
  retroactive by construction: a folder renamed by an older build is corrected
  on the next scan, with no migration.
- **Substituting the cwd is not enough on its own — the file has to be
  repaired too.** pi reads the stored cwd back out of the session header and
  refuses to resume when it no longer exists, printing
  `Stored session working directory does not exist` and exiting 1 before the
  RPC loop starts (its `core/session-cwd.ts`; only interactive mode offers the
  "continue in current cwd" prompt, and no flag answers it up front). So a
  renamed sandbox listed all its chats, handed pi the right `cwd`, and every
  one of them still died on click with nothing on the chat to say why.
  `libs/session-runtime/src/pi/session-cwd.ts` rewrites the header: `app:renameSandbox` does it
  for the whole subtree as part of the rename, and `spawnSession` repeats it on
  resume for anything the rename never covered — a sandbox renamed by an older
  build, or a folder moved in Finder. The resume-time pass fires only when the
  stored cwd is genuinely absent and the replacement genuinely exists, so an
  unmounted volume is left alone rather than rewritten somewhere else. A
  fork's `parentSession` moves with it, since that path contains the parent's
  own mangled cwd.
- **Flat nav rows**: `New`, `Artifacts`, `Skills`, `Routines`, `Machines`. `New` routes to the home
  screen; it does not spawn a session, because the folder and the first prompt
  are chosen there. Artifacts, Skills, and Routines open global pages (below).
- **Session list**: pinned, then sessions grouped by project. Each row: name
  (or first-message preview), relative time, state. Drag a row with the mouse
  above or below another in its section to reorder it (a touch or pen
  long-press opens the row's menu instead), or use its context menu's **Move up /
  Move down** or **Alt+↑ / Alt+↓** while focused. Open, suspended and closed
  sessions share one order, persisted by session file path across restarts.
  First-turn rows become reorderable once pi reports their file path, without
  waiting for the transcript scan. New sessions appear above the saved order.
  Pinned sessions reorder within Pinned; dragging never changes a session's
  project, pin state or running process. Search and multi-select temporarily
  disable reordering. A thin accent insertion line marks the drop position;
  rows stay still until drop, the list scrolls near its edges, and Escape
  cancels without saving.
  Starting/working lanes use the shared
  [Phosphor Beacon](style-guide.md#loading-identity--phosphor-beacon), an amber
  edge rail and a status chip in place of the timestamp. Context menu
  (`laneActions`, the list Host lanes use), in order: Open, Move up / Move
  down, Rename… (the inline rename a double-click opens), Session tree…,
  Finish conversation… (or
  Reopen conversation; Restore worktree… once its worktree is gone), Make
  routine…, Pin, Lane marker…, Open pull request (when the lane has one; this
  is the keyboard route, the chip is mouse-only), Stop (live lanes, as on a
  Host lane, labelled with the ~200 MB it reclaims; the row then reads
  suspended), Mark read (unseen lanes), Fork, Clone, Export HTML…, Copy debug
  info, Copy spend (once the lane has spent anything), Delete (trash).
  Live-only rows offer Open, Move up / Move down, Rename…, Export HTML… and
  Delete, even before a transcript exists. Delete confirms that any
  running turn will stop; failures remain visible for retry.
- **Per-workspace lane search**: a magnifier in each group header. See
  [lanes.md](lanes.md#finding-a-lane).
- **Group header toolbar**, always visible: the magnifier, a kebab, and `+`
  for a new session in that folder. The kebab holds Select all / Clear
  selection, **Move up / Move down** (this is where recents are reordered) and,
  for a project folder, **Remove from sidebar** (behind a second click that
  says files stay on disk). For a sandbox it holds Rename sandbox and Delete
  sandbox (the latter behind a second click) instead. A project folder is only
  ever _forgotten_, here or from Settings → Folders; renaming is offered
  for a sandbox because the folder is Phosphor's own. Rename closes the
  sandbox's running chats first and says so in the prompt; see
  [settings.md](settings.md#folders) for what a rename moves and what
  removing a project does.
- **Loading states per group**: never attempted → skeleton rows; partly
  scanned → the rows we have plus `loading N more folders…`; errored →
  "Couldn't load sessions" with Retry. A group is the main repo plus every lane
  under `<repo>/.phosphor/worktrees/`, folded in. An expanded group scans all of
  them; the 8-workspace cold-boot cap governs collapsed ones.
- Footer: up to two **update rows** above the account row: the Desktop app, then
  the machine in scope or the machine an update is running on. Silent unless
  there is something to act on or in progress; a row appearing grows the footer
  upward, so the account row never moves ([updates.md](updates.md#surfaces)).
  Version and platform are in Settings → About.
- **Account row**: a 28 px avatar, name and GitHub login when signed in, or
  a neutral avatar and Sign in when signed out. Its popover opens above the
  row. It always lists Machines with an online count: This Mac where the
  client runs local lanes, plus every Host that is up. Signed in, it also
  shows a 40 px avatar, name, login and email above it, then Settings with its
  shortcut and Sign out. Signed out, Machines is followed by optional GitHub
  sign-in and Settings. Signing in shows browser
  progress and Cancel. The gear opens Settings directly. Keyboard navigation,
  Escape and outside-click dismissal return focus to the row. No token reaches
  this UI ([settings.md](settings.md#phosphor-account)); Settings → Phosphor
  account shows the same profile and Sign out. Send feedback lives in the
  Settings footer ([feedback.md](feedback.md)).
- Collapsible (Cmd/Ctrl+B), width-draggable.

## Pane system

The main area is the chat plus **one float pane**, split by a drag handle and
persisted per session (selection, side, split size, fullscreen; localStorage,
pruned on dispose). The float region hosts exactly one pane at a time
(`RightPane = 'files' | 'changes' | 'terminal' | 'artifacts' | 'subagents' | null`,
`libs/client-ui/src/stores/layout.ts`), opened from the top bar's switches, the command
palette or the shortcuts above.

1. **Chat pane** — always present ([chat.md](chat.md)).
2. **Files pane** — explorer tree plus Monaco tabs ([files.md](files.md)),
   itself split by a second handle. Opening a file from the tree, a chat chip or
   a diff lands here.
3. **Changes pane** — the working tree's modified files and their diffs. Files
   and Changes are two views of one "working tree" surface, so they share a
   segmented switcher in the pane header.
4. **Terminal pane** — tabbed terminals ([terminal.md](terminal.md)).
5. **Artifacts pane** — gallery plus viewer
   ([extensions.md](extensions.md#the-artifact-tools-and-what-each-one-costs)).
   Opens itself on a session's **first** artifact, and only when that session
   has no pane open already. A background session never yanks the foreground
   pane, and a new version never steals selection from an artifact you are
   reading. A resumed session's pane fills from the artifact store
   ([extensions.md](extensions.md#the-artifact-store)), so artifacts that
   compaction or a provider switch dropped from pi's context still show; it
   falls back to replaying `get_messages` if the store fails. The
   cross-session index is the global Artifacts _page_, below.

6. **Subagents pane** — a stable run/child navigator and independently scrolling
   read-only activity preview ([chat.md](chat.md#sub-agents)). The top bar,
   command palette, current-work summary and notice links all open this same
   session pane. The summary combines foreground/background evidence and remains
   visible while another pane is open; the top-bar badge mirrors its count and
   attention/unavailable signal. One selector (`features/chat/workBadge.ts`)
   feeds that badge, the browser's Subagents pane tab and the phone lane sheet's
   Subagents row ("2 subagents active · Needs parent attention"). Narrow panes show the list or selected detail with Back to runs;
   wide panes show both. Its controls reuse `PaneShell`, including side swap,
   fullscreen and close.

The artifacts toolbar carries **two exports that are not the same thing**, and
they no longer share a glyph: a tray saves the _source_ (a save dialog on
Desktop, "Download source" in the browser), a page prints the _preview_ to a PDF in
Downloads. PDF export is Desktop-only: printing in the page would render model
HTML in the app's own origin. The PDF prints what the preview
renders, so it returns to the Preview tab and waits for an async render first,
and it toasts either way — a silent success reads as a dead button.

Beside **Copy source**, a chain-link **Copy reference** puts
`artifact://<piSessionId>/<slug>` on the clipboard (with `#vN` when an older
version is selected), for pasting into a prompt. The agent reads it with
`artifact_read` ([extensions.md](extensions.md#the-artifact-tools-and-what-each-one-costs)), so it works in the
lane that made the artifact and in any other lane on the same machine. It is
disabled until pi has reported the session's id, and for a code block promoted
into the pane, which pi never saw.

**Find** has one bar and one set of toggles, and each surface points it at its
own text:

- **Cmd/Ctrl+F** opens find in the innermost surface around focus, or around
  the last click when that click landed on something that does not take focus,
  such as most of a rendered artifact (`components/search/findTargets.ts`).
  Anywhere else it opens the transcript's bar
  ([chat.md](chat.md#find-in-a-session)). Monaco and the terminal keep their
  own find.
- **In an artifact**, find searches the rendered preview of markdown, code and
  Mermaid diagrams. HTML and SVG previews are sandboxed iframes it cannot
  reach, and a chart is a canvas, so for those it switches to the Code view.
  The diff is Monaco, which has its own find. Moving to one of those views
  with the bar open says it cannot search there, next to a Switch to Code
  button. A model rewriting the artifact while the bar is open re-counts and
  keeps your place in the count (the third match stays the third), without
  scrolling.
- **Cmd/Ctrl+Shift+F** searches the workspace's files from any focus,
  including the editor and composer. It opens the Files pane on its search
  panel ([files.md](files.md#search-in-files)).

Rules:

- Drag-to-resize at 60fps. Dragging is the only gesture; there is no
  double-click-to-reset.
- Layout persists **per session**, so lanes keep independent arrangements
  across switches and restarts. Default: chat 55% / pane 45%, pane on the
  right. The Files pane's inner tree/editor split is per **workspace**, since
  that ratio is a property of the project, not the lane.
- The float pane can swap sides with the chat (⇄ in the pane header).
- Fullscreen (↗) overlays the main region (sidebar and top bar stay) and never
  resizes the split underneath, so exiting restores the exact prior layout.
  A stable portal container moves between the split and fullscreen slots;
  docking and fullscreen do not remount pane contents or discard drafts,
  disclosures, pending actions or reading position.
- Sessions in a workspace run **concurrently**. The chat shows the active one;
  switching between live lanes is instant; background sessions keep streaming
  into their stores. A lane whose process is not up yet has to be spawned and
  replayed first, and that wait gets its own overlay — see
  [lanes.md](lanes.md#switching-lanes).

**Changes navigation:** each file has a keyboard-operable Open button, separate
from Revert. A diff opens with focus on its Back button, and returning restores
focus to the originating row. Diffs use the editor's saved font.

## Theming

Light / Dark / System in settings. Tokens are CSS variables consumed by
Tailwind; surfaces that take a theme object (Monaco, xterm, Mermaid, Chart)
each carry a mirrored copy, listed in [style-guide.md](style-guide.md#color).
All switch together, live, no reload.

## Action tooltips

`components/Tooltip.tsx` owns action hints across the renderer. One
`TooltipProvider` wraps startup and the app, including portalled menus and
modals. `TooltipButton` is an unstyled native button with the existing refs,
events, and disabled semantics; the shared form, pane, composer, copy, and menu
controls use it. It consumes legacy `title` props instead of emitting native
browser tooltips, preserving descriptive information for assistive technology.
Text actions reuse their supplied React labels. Icon actions supply a name;
complex rows can supply an explicit `tooltip` string or structured `ActionHint`.
`TooltipLabel` and `TooltipSummary` retain native label/disclosure semantics.
Other custom targets use `tooltipProps()` or an explicit `data-tooltip`.

The host reads only those opt-in attributes, not DOM text or native titles.
It shares one pending opening and one visible bubble per window; Floating UI positions it
above the target and flips/shifts at viewport edges. Positioning observers exist
only while a hint is open. A source-contract test prevents new raw buttons and
native tooltip titles; iframe titles remain accessible frame names. Third-party
editor UI, native menus, terminal contents, and sandboxed HTML are not modified.

Hover waits 650ms for every target. Leaving early cancels it; leaving a shown
hint's target closes it after a 100ms grace. The bubble is click-through, so a
hint that overlaps a neighbouring control never intercepts its click.
Keyboard navigation shows hints immediately without moving focus, while mouse
clicks and touch do not. Existing active-descendant pickers retain their input
focus and option descriptions, rather than popping hints over the typing area.
Click, scrolling, typing, focus loss, target removal/change, and window
deactivation dismiss hints. A dismissed hint stays dismissed until a fresh
entry/focus. Expanded menu triggers can set `data-tooltip-open` to suppress hints.
Escape dismisses a visible hint before its menu/modal or a running turn, through
the existing depth-aware Escape coordinator. Hints contain no interactive content.
The visual recipe lives in [style-guide.md](style-guide.md#action-hints).

## Menus

`components/ContextMenu.tsx` owns item menus. `ContextMenuHost` is mounted once per
shell; `showContextMenu`, `showContextMenuAt` and `showMenuBelow` open it and take an
optional `{ title }` naming what the menu acts on.

An element that has a menu spreads `useMenuTriggers(items, { title, disabled })`
onto itself, which opens the menu three ways:

- **Right-click** opens it at the pointer.
- **Keyboard**: the ContextMenu key or Shift+F10 opens it below the element. Text
  fields inside the element keep those keys.
- **Long-press**: holding a touch or pen pointer for 480ms opens it at the press
  point and asks for one 10ms vibration where the browser has the Vibration API
  (iOS has none, so it stays silent). A client with a device port (the phone
  app's `window.phosphor.device`) ticks its native selection haptic instead. Moving more than 10px, `pointercancel`,
  release or a scroll cancels the hold, so rows still pan. A mouse hold never
  opens it. The click that follows a long-press is swallowed, on the element and
  on the menu that opened under the finger, so the row does not also open.
  Android Chrome's own long-press `contextmenu` is deduplicated: whichever comes
  first opens the one menu and the one vibration.

`disabled` opens nothing and lets every event through. Elements with a menu carry
`data-menu-trigger`, which turns off the iOS callout and text selection on hold.
The hook's handlers compose with the element's own: `onClick` needs nothing, and a
caller with its own `onKeyDown` calls the hook's first and skips its own when the
event's default was prevented. Desktop's local lane rows, live-only rows and
workspace group headers use it, and so does the Host lane row on every surface,
in Desktop and the browser ([Lanes](lanes.md#remote-lanes)).

On an expanded form factor the menu is a popover clamped inside the window, with
hints and shortcuts as muted text and tooltips. A label never gives way to its hint:
a long hint, such as a disabled row's reason, wraps beside it. Escape, an outside
press or window blur closes it. On a compact form factor (a phone) the same items render as a bottom
action sheet (`components/ActionSheet.tsx`): the title as its head, each hint as
visible text under its label (a disabled row's hint is its reason), danger rows in
red, separators as gaps between groups, and a Cancel row. Backdrop tap and Escape
close it; focus moves into the sheet and returns to the element on close.

## Global surfaces

- **Global pages** — Artifacts, Skills, and Routines (sidebar rows). Full-main-region
  overlays belonging to no session, so they work from the home screen; any
  session activation closes them. Skills lives only here: browse, create,
  import/export and install into pi's global or project roots. The Artifacts
  page lists every artifact in the artifact store, from open, closed and
  deleted sessions. Forks that still share a version fold into one row,
  preferring an open session. Opening one jumps to its session with the pane
  on it, resuming a closed session first. A session that cannot be resumed is
  tagged ("Session deleted", or "Folder missing" when its workspace is gone)
  and its artifact opens read-only on the page; a deleted session's can be
  removed there.
- **Skills machine context** follows the active lane by default. Its header switcher
  offers This Mac and Hosts announcing `skills.read`. Remote skills are not edited in
  place; **Share** clones any skill to another machine
  ([Skill sharing](remote-desktop.md#skill-sharing));
  unavailable machines never fall back to local skills. Remote machines show their
  models and providers on the Skills page; This Mac shows them in Settings.
- **Skills discovery** is a capability workbench: outcome filters, task fit,
  evidence and limitations precede an expandable review/install section.
  Vercel React guidance and NVIDIA cuOpt routing install at reviewed commit
  pins; related benchmark results are not promises of local gains. Trail of
  Bits dimensional analysis is an external-plugin offering, not a standalone
  pi install, because its dedicated agents live outside the skill directory.
  Existing libraries remain expandable and searchable. Add is explicit,
  global, and installs only the skill bundle, not runtimes or dependencies.
  Yours retains source grouping, inspection, draft hiding, updates and deletion.
  A skill opens on **Preview**, **Source** or **Files**. Files is a folder tree
  with sizes and per-folder totals, the same files Export copies. A relative link
  in a skill's Markdown opens that file of the skill, not a workspace file.
  Preview renders Markdown only; other files show as text. A Host skill shows its
  files and sizes but no folder path.
  Writable bundles have **Source → Edit source → Save source / Cancel edit**, for
  the main skill and its reference files. Read-only package/foreign skills stay
  read-only. Save failures keep the editor open. Availability changes apply to
  new sessions or `/reload`. The included `visual-artifacts` skill is a user-owned
  copy; **Restore artifact skill** reinstalls it only if removed, without
  overwriting edits. See [its lifecycle](extensions.md#the-artifact-tools-and-what-each-one-costs).
  Your own roots come first, then one read-only group per package
  (`Package · pi-subagents`), so each extension's skills are visible. When pi
  cannot be asked, the fallback scan still reads installed packages' skills.
- **Routines** — local scheduled tasks producing fresh lanes, with configuration,
  next-run previews, history, and explicit unattended access. Runs are owned by
  main, not this page; closing it never stops the scheduler. See [routines.md](routines.md).
- **Machines** is always available; see [below](#machines).
- **Toasts** — a stack at the top right, under the top bar, newest first and
  capped at four (also used by extension `notify`). Each is a square card on
  the drawer's grammar (`notifications/ToastCard.tsx`): the raised surface, a
  hairline strong border, the small radius, and a tone bar down the left edge
  (the kind's colour, a receipt's machine colour, a PR notice's verdict), then
  the glyph, a title line, its line and any actions. Errors are `role="alert"`;
  the stack is `aria-live="polite"`. A notice about a lane
  names it the way its sidebar row does (marker and title) and clicking it
  opens that lane; so does the lane's row, since any navigation to a lane
  dismisses its notice. A lane holds one notice at a time: a lane that comes
  up, is named and then finishes behind your back is one card that updates
  (with a small bump), not three. Timers pause while a card is hovered or
  focused and while the window is blurred, so a notice that lands while you
  are in another app is still there when you come back. Errors stay 9s, cards
  you can open 7s, the rest 5s. While the notification drawer is open, a
  notice it keeps lands there instead, and other toasts stack beside it.
- **Notification drawer** — the bell at the right end of the top bar counts
  new notices and opens a right-hand column styled like the left navigation,
  on Desktop and in the wide browser. The phone's top-level tab headers carry
  the same bell; it opens a full-height bottom sheet, with touch-sized rows and
  visible remove buttons. Opening a lane keeps the wide drawer open and closes
  only the phone sheet, leaving other notices new.
  It keeps what a toast leaves behind: lane notices, anything you can open,
  and every warning or error (a one-line "Copied" only toasts). One entry per
  lane, or per explicit key (a PR's is `pr:<prKey>`), updated in place, which
  makes it new again and moves it to the top.
  A lane receipt shows the same parts as its toast (`notifications/LaneReceipt.tsx`):
  the row carries the reply's line and the facts, and clicking it opens in
  place to the machine, repository and branch and to Open lane / View changes
  / Retry. Other rows open what they point at.
  New entries sit under **New** in the accent colour; they become seen when
  you dismiss or open their toast, open the row or act on its receipt, go to
  their lane, use Mark all seen, or explicitly close the drawer, and then move to
  **Earlier** in a muted tone. Expanding a receipt does not count. Rows can be removed one at a time and Earlier can be cleared. Seen
  entries age out 24h after they arrived, new ones after 72h, and the list
  holds at most 50. Entries are memory only and leave when their lane closes
  (PR notices stay: they open the lane from its file or its Host). Browser notices also clear
  on account loss. The browser's quiet permission offer and native delivery
  contract are in [Web client](web-client.md#notifications).
- **PR change notices** — `stores/prTransitions.ts` watches PR status and
  speaks when a PR a lane owns, This Mac's or a Host's
  (`features/sessions/prLaneIndex.ts`, never a reviewed or mentioned one),
  changes in a way worth interrupting for
  (the `important` changes of `prChanges`: failed checks, an approval,
  requested changes, a conflict, ready to merge, merged or closed). The first
  answer per PR after launch is only a baseline, a read that failed or found
  GitHub unavailable says nothing, and the Lanes "PR status" setting silences
  it. Each PR holds one notice: a newer change replaces it and lists every
  change since you looked ("Since you looked: …") until you open or dismiss
  it. The row and the toast show the PR's verdict bead, "#57 Rocky review
  failed (not required)", the lane and `repo#57`, then **Open lane** (the
  lane, with its PR inspector on that PR) and the one hand-off that fits:
  Ask agent to fix (red checks), to address (changes requested), to update
  (a conflict), or Open on GitHub (ready to merge); merged has none. A
  hand-off drafts into that lane's composer and is never sent. While
  Phosphor is not the focused app, the same notice also goes to the
  operating system (`app:notify`: title "#57 …", body "lane · repo"; for a
  Host lane, title "#57 Branch conflict" with a fixed word for the change kind
  and body the machine label, which keeps repository and branch names, check
  names, reviewers and the lane title off lock screens as Host attention does);
  clicking it brings the window forward and
  opens the lane on that PR. In front of you the toast says it, so there is no
  native one. Desktop attaches the watch in `AppOverlays`, the browser shell in
  `CompactApp` (see [Web client](web-client.md#notifications)).
- **Status strip** — the bottom of the chat pane, only while a session has
  something to say: an MCP chip (`connected/enabled`, tool count, "N need
  attention"; opens Settings → MCP Connectors), a sub-agent chip (background
  runs from pi-subagents' `subagent-async` widget, or the `claude-subagents`
  key of a session recorded before provider 0.9.0), and whatever prose an
  extension pushed through `setStatus`. `setStatus` is pi's only channel for
  extension state, so it doubles as a data bus: keys carrying structured
  payloads (context breakdown, rate limit, MCP, sub-agents, headroom) are
  filtered out of the strip and parsed by the component that owns them, and
  the composer's widget slot filters its structured keys the same way
  ([extensions.md](extensions.md#the-status-channel-is-a-wire-contract)). Crash notices are not here; update availability is the sidebar's
  update rows.
- **Command palette** (Cmd/Ctrl+K): new session, go to file, toggle sidebar
  and each pane, open the Artifacts/Skills pages, rewind, expand/collapse tool
  output, settings and keybindings, theme, open a folder, switch workspace,
  open a session. On a remote lane, local folder/recents/disk-session commands
  and rewind are omitted; the Artifacts/Skills page commands open that Host's
  pages, and that Host's lanes, "New lane in <folder>" for each of its folders
  and "Add folder on <Host>…" (where the Host lets this device add one) stand
  in for them. The same filtering applies on Host home,
  using the sidebar's selected machine rather than This Mac's home workspace.
  Target switches refresh the command set. This Mac searches all scanned sessions
  in the current cwd before rendering at most twelve matches, not just its first
  eight. The browser opens the same palette from Search lanes and pages in its
  header, phone Settings' title row and phone lane header, with a full-screen phone presentation.
  Its inventory searches all Hosts and routes to browser pages, not native
  workspaces or pane commands ([web client](web-client.md#palette-and-find-in-chat)).
  Distinct from the chat `/` command menu.
- **Host home Files**: with no lane open and a Host selected in the sidebar,
  the top-bar Files button opens read-only configured-repository browsing.
  Disconnected machines or missing `workspaces.read` disable it with a fixed
  reason. Changing the switcher or opening a lane closes this home pane;
  This Mac's home does not offer it.
- **Empty states**: This Mac's home takes its setup while This Mac cannot
  start a lane (`app/useLocalSetup.tsx`): pi missing or outdated → one-click
  Install/Update pi with the install command (`PiMissingScreen`; the hook owns
  the install, so leaving the home does not lose it), then the one-time
  recommendations (`GettingStartedScreen`, which the restore of the last
  session waits for); no open folder → the
  folder picker with recents (`WorkspacePicker`). Only local lane creation
  waits: the setup sits under the composer's machine picker
  (`HomeComposerSlot`), filling a local home, or only the composer slot on a
  Host home, which stays whatever the composer targets. On a local home a Host
  composer target shows the Host's start page. This Mac's Machines readiness
  row shows the same install command. No
  sessions → "Describe a task…" hero.
- **All machines:** the shared Home board in place of This Mac's lane grid:
  every machine's lanes in Needs you, Working and Recent, the same board a
  phone's Home tab shows ([web client](web-client.md#shared-pages-and-responsive-shells)).

## Home workbench

Home keeps the first-prompt composer fixed below a separately scrolling,
responsive lane grid. Each tile belongs to a session in the selected project,
including its worktrees and live sessions the disk scan has not found yet.
Live names override scanned names. Status, PR, branch and actions reuse the
lane board's existing classification and merge/update flows; idle is not a
claim of success or review approval. A tile's PR column comes from the lead PR's
`prVerdict`, the verdict the sidebar beads and the header pill show, so Home
never reads a lane differently. A conflicting PR or one with no CI never reaches
Ready to merge, and a PR in the merge queue is opened rather than merged
locally. Each card shows the lane's PR beads, and its line names the lead PR
("#57 · …").

On entry, actionable work comes before idle history. Positions are then stable
while the project's home stays mounted: updates, first save and suspend/resume
do not reorder tiles; new lanes append, deleted lanes leave. There is no persisted pinning or independent dashboard registry.
Completed/idle lanes stay available rather than disappearing. The grid uses
available pane width, collapsing to one column when needed.

The activity preview reuses chat tool summaries and the versioned background
snapshot parser. It shows at most three background roots, marks incomplete
previews, and never equates roots/workflows with a count of agents. Missing
activity is not fabricated: unopened transcripts show an invitation to open
the lane. “View subagents” activates that lane and opens its shared docked
Subagents pane; no inspection requests or activity polling happen just from
viewing home. Questions open their lane's
existing dialog rather than gaining a second answer path. The ledger and
collapsed project statistics remain below the tiles.

## Machines

The list has two groups: This computer, then Hosts (sorted online first, then
by label). One row (`MachineRow`) and one detail (`MachineDetail`) draw every
machine from a `MachineOverview` (`features/machines/machineOverview.ts`):
`useLocalOverview` for this computer, whose id is `'local'` as everywhere else,
and `hostSummary` / `useHostOverview` for a Host. What only an enrolled Host has
(rename, heartbeat, setup notices, Reconnect, removal) is data on the overview,
not a second component.
Each row is one line of name plus a muted subtitle (hostname when it
differs, platform and architecture, Host version, non-zero lane counts, last
seen), then readiness dots (pi, Claude, Tailscale; amber with the reason
in a tooltip) and one status pill in a fixed-width column so the dots line up.
This computer's subtitle is its platform, pi version and live lanes; its dots are
pi, Claude and Tailscale, and its pill is what they add up to: Checking…, Ready, the
one problem, or N issues. This computer needs Tailscale only to reach Hosts, so
until the account has one its Tailscale is muted, not a problem. A Host's pill comes from `machineHeadline` and is its single status:
Connected, Connecting…, Waiting for setup, Not reachable, Tailscale stopped,
Update needed, Access refused, Identity mismatch, Stopping or Offline. No surface
pairs two verdicts such as "Online · Not reachable yet". A never-connected or
offline Host shows no readiness dots or lane counts, because those are only as
fresh as its last heartbeat. Under each row, indented, are that machine's
running lanes (`MachineTasks`): lanes working now and lanes waiting on you,
questions first, each with its title, branch and Working or Needs input. Up
to three show; the rest are a link to that machine's lanes. A row opens its lane.
This computer's come from live sessions (a streaming turn or an open dialog). A
Host's come from its live snapshot, and only while it is connected, so the
subtitle's "N running · N need you" is current; heartbeat lane counts are the
fallback. The page subtitle sums the fleet in words, this computer first under its
platform label ("This Mac ready · 4 Hosts · 1 connected · 2 need attention · 1 offline").
The whole row opens a stable detail view; live updates do not reset selection.
Signed out, only this computer is listed, with an optional GitHub sign-in panel.
Signed in with no Hosts, Add a machine opens guided setup. There are no sample
machines. Remote lanes, machine filters and per-lane connection chips use
authenticated Host snapshots. The home machine picker follows the sidebar
selection (All machines uses This Mac), with a user override until the next
sidebar change. Remote creation uses that machine's configured repositories and
provider catalogue, never a local fallback.

The Host home composer is This Mac's composer over that machine's folder, model
and thinking choices.
[Remote creation](remote-desktop.md#machine-context-and-lane-creation) owns isolation,
branch collisions and window-local thinking memory.

Main owns directory traffic. Realtime is only a debounced change signal, with
60 s polling while disconnected. A 5 s local timer updates relative times and
judges silent Hosts down after 90 s, using the server clock correction. No
account means no control request. Loading is visible everywhere it takes time:
the first directory load shows skeleton rows, a later refresh shows "Updating"
beside the Hosts heading without hiding them, and this computer's checks,
provider lists, Claude detail and On this machine counts each show a spinner or
skeleton until their own read settles. A failed count reads Unavailable, never
zero, until Check again reads it again. Offline and account errors are explicit and offer retry.

A Host's detail has one **Back to machines** breadcrumb, then a compact identity
header (an h2 label with Rename, the status pill and a **Machine actions** menu containing
Reconnect, Check again and Update Host…, which opens Settings → Advanced; Reconnect and
Update Host… need a published address), followed by **Overview / Settings** navigation. Add a
machine and debug actions belong to the list, not a selected Host. The same header
and responsive container run in Desktop and the browser; the browser does not gain
This Mac's settings by getting wider. Long machine names occupy at most two visual
lines; the heading retains the full text and long names expose the app's focusable
hint. Overview has cards in two columns: Readiness and On this machine on the
left, Providers and Details on the right. Readiness opens with a Connection row
from the shared reachability rule, then pi, Claude Code and Tailscale. A passing
row says what is true ("Signed in and ready"); a failing row opens to its
explanation and the one command that fixes it, so each fix appears once.
Waiting for setup and Connecting… are progress, shown with a spinner and no
command. The card header reads "Reported N ago" (Hosts re-check every minute and
report with each heartbeat), plus "checked N ago" after Check again, which
reloads machines from control and re-reads providers and Claude detail. An
offline Host's last report is shown muted under "As last reported", without
fixes; its Connection row says when it last checked in and offers
`phosphor service restart`. With no published endpoint, Tailscale reads "Running,
but its address is not published" and the fix appears under Connection:
`phosphor setup` on a Mac, `sudo tailscale set --operator=$USER && phosphor setup`
on Linux. The Claude Code row names the missing part (provider missing or
outdated, Claude Code missing, signed out); older Hosts keep the single status.
This computer's row names the same parts, read from its pi packages and Claude Code.
A missing or outdated Claude Code has one remedy on every machine:
Settings → Extensions → Claude Code, which installs it or says how. A Host whose
Settings cannot open (unconnected, or too old) offers `phosphor setup` instead.
Signed out is the same: sign in under Settings → Extensions → Claude Code, and only
a Host whose Settings cannot open offers `phosphor providers login claude`.

Providers lists the connected Host's providers, signed-in first, after "Checking
providers…" over skeleton rows. A connected Host that does not let this device read
them says "This device may not read providers on X". Not signed in
is neutral, not a warning, because most people use one or two. The rows are
Settings → Accounts' own (`ProviderList`), read-only. Supporting Hosts link to
**Settings → Accounts** rather than duplicating authentication controls; older
ones show the `phosphor providers login` command.
The detail's **Settings** tab opens Settings itself, scoped to that Host (the dialog
on Desktop, `/pages/settings/<host>` in the browser); the page holds no copy of the
Host's settings. [The settings contract](settings.md#host-machine-settings) owns their
review, authority, drafts and timing. Advanced's only action is **Pause and
update**, a confirmed Host update ([host.md](host.md#updating)); otherwise it is
read-only, with no shared local/remote raw editor and no automatic service restart.

Signing in happens in Settings → Accounts on that machine; on a Host it runs in a
private terminal there, and credentials stay on the Host.

The collapsed **Details** disclosure holds a Host's hostname, platform,
Host version, its pi version where this device may read its settings, enrollment date, the published address, and a copyable fingerprint
and machine id. On this machine previews at most three lanes using the shared
sidebar row presentation, with a View all link when there are more, alongside
capability-gated skills, routines and artifact counts linked to machine-filtered pages. Down lanes stay labelled last known.
The counts are the machine's own: skills without a workspace's, routines that are not
archived. The health check counts skills and routines the same way.
This computer's On this machine is the same card: its newest lanes from the sidebar's
sessions, with the same content (state dot, title, time, branch) on the same row
primitive but without the lane menu, and its own skills, routines and artifact counts.
Its lane count (View all N lanes) covers the folders the sidebar has scanned, while a
Host's counts all of that Host's lanes.
A never-connected Host shows "Waiting for X to finish setup" with
`phosphor setup` (it resumes where it stopped) and a Troubleshooting disclosure
with `phosphor service status`, `phosphor service install` and `phosphor run`.
A Host offline for over a day suggests `phosphor service status`. Rename edits
the label inline: Enter or blur saves, Escape cancels, and failure restores the
saved label with an inline error. Remove confirms that the Host stops at its
next heartbeat. Lanes, routines and files stay on that machine and return when
it is added again: rerun `phosphor setup` on it and approve the new code in Add
a machine. The re-added machine has a new id, so Desktop's per-machine
preferences for it (model and thinking picks, pins, filters, routine drafts)
start fresh.

This computer's detail is the same view without what needs enrollment: its
platform label as the heading (no Rename), the pill its checks add up to, and a
Machine actions menu with Check again, which re-reads pi, Claude Code, Tailscale
and its providers, and **Update Phosphor…**, which opens Settings → Advanced, as a
Host's **Update Host…** does, where the app can check for updates. The same
Overview / Settings navigation follows: Settings opens Settings →
Accounts for this computer. Readiness lists pi, Claude Code and
Tailscale; Providers lists its subscriptions with Settings → Accounts' rows and
**Provider settings**, opening on the last read by Accounts, the health check or
the model catalogue, or one still in flight (each read runs one `pi auth check`
per provider), and reading again on a Check again made while it is open; Details
holds its platform and architecture, Phosphor version, pi version and live lane
count; the terminal opens a shell at home. It has no Connection row or Remove.

### Health check and debug log

The page header carries a status badge, a refresh button and a debug log
toggle. The badge sums live state and the last health check from the past 10
minutes: All systems normal, N issues, N offline, Connecting…, Waiting for
setup, Control unreachable or Checking…. It opens a popover; refresh runs the
check directly. The check only reads (nothing restarts): the control plane
(reloading the directory), then this computer's Tailscale, pi, providers, models,
Claude Code, skills, routines and live lanes, then per Host its heartbeat and
connection and, when connected and granted, the same providers, models, Claude
Code, skills, routines and lanes. This computer's Tailscale step says what its
readiness row says: until the account has a Host it reads "Needed only to reach
your Hosts" and adds no issue to the badge. Each step shows its time in ms. A Host that is not
connected gets one "Skipped until connected" line instead of six. Each Host
section has Reconnect (`hosts:reconnect`), which re-reads the directory, then
drops and reopens that Host's connection; open lanes resync. The popover links to the log.

The debug log docks under the page and shows what this computer exchanges with
the control plane and its Hosts, newest at the bottom. It is metadata only:
direction, kind (call method, command op, event type, frame type), shortened
lane and request ids, sizes, round-trip times and error codes. It never shows
prompts, transcripts, file contents, terminal bytes, tokens or paths. Main keeps
the last 2000 lines in memory (`hosts:traffic`, nothing on disk), and the open
panel polls every 500 ms from its last cursor, saying when older lines were
dropped. Filters: peer, text, errors only, and pings (hidden by default). Pause
stops polling, Clear empties the view, Copy puts the visible lines on the
clipboard as tab-separated text with UTC milliseconds. The log is Desktop's
(`hostTrafficLog`): the browser has no `hosts:traffic`, so its Machines page has no
debug log toggle.

Add a machine is disabled while signed out. The guide checks this computer's
account and read-only local Tailscale readiness, then shows a copyable terminal
command to install the Host and run guided `phosphor setup` on the other machine.
I have a code leads to code entry and fingerprint approval with an editable label.
It follows the enrolled machine online and leads to separate provider sign-in.
The [Add a machine flow](remote-desktop.md#add-a-machine) owns installation details.
Codes accept either case and an optional separator, format as four letters per
group, and submit with Enter. Invalid, expired, rate-limited and network errors
stay on the current step. Approval is enrollment, not an execution grant.

### Remote workspace context

An active Host lane's sidebar header shows its repository and machine names.
Its menu offers Host folder registration, not This Mac's recent folders. Remote
workspace group menus can remove the configuration entry with confirmation;
files are kept. The folder browser uses the Host home as its root and never
opens a local folder picker. Show hidden lists dot folders for that dialog only.
New folder creates one folder in the folder being viewed and opens it, so Add
this folder adds it; it needs control capability. On a phone the name field
neither capitalises nor autocorrects, and Return creates the folder. An older Host's refusal says to
update it. Skills, Artifacts and Routines default to the sidebar
machine, with a window-local page override reset by the next sidebar change.
