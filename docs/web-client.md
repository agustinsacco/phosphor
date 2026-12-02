# Web client

The browser client lives in `apps/web`. It imports the browser entry of
`libs/client-ui` (exported as `compact`); Desktop imports its native entry.
Full feature pages, remote creation, chat, approvals, resources and their stores
are shared production components, not parallel mobile implementations. The iOS and
Android app has no screens of its own: it runs this same compact shell in a packaged
WebView realm over a native broker ([apps/mobile](../apps/mobile/README.md#packaged-realm-transport)).
Desktop's bootstrap, preload and local lanes remain separate and work without account sign-in.

## Account and Host boundary

The browser adapter is installed before the UI imports. Account requests use
same-origin HttpOnly cookies and session-bound CSRF, never native bearer tokens.
The app origin is isolated from the public site and native API. See
[Control](control-plane.md) for cookie admission, OAuth and configuration.

Directory records authorize discovery, not lane access. Short-lived grants stay
in memory; direct Host HTTPS/WSS connections verify the enrolled key and the
challenge proof before exposing data. `libs/host-client` supplies the same
connection, projection and typed resource routers as Desktop. Completion fences
follow the owner and the operation's actual Host, not unrelated connections.
The Host must admit the exact browser Origin; native no-Origin clients remain
supported. There is no public Host tunnel or control-plane lane-content relay.

`IPC_WEB` classifies every unchanged `PhosphorApi` invoke as supported remote,
browser-local or explicitly unsupported. It is not an arbitrary IPC tunnel.
Account loss clears adapter authority and UI drafts/prompts before another owner
mounts. Only a 401 signs the page out. A 403 fails that one request (a stale CSRF
token or client id, a challenge page) and the page stays signed in; the session
check is the exception, where 403 means the account is refused. Sign-out warnings
distinguish confirmed logout, pending remote cleanup and unconfirmed network
outcomes; only the last two offer Retry sign out, and a retry that finds the
session already gone (401) completes it. Other tabs hear about a sign-out once it
settles; each drops its state and asks Control again, so a later sign-in reaches
them. A failed sign-in returns to `/?signin-error=<code>`: the sign-in screen shows
a short message for the code and the parameter is removed from the address.

The Host bridge opts in to [resource invalidations](remote-protocol.md#resource-invalidations)
with its lane subscription. Open views coalesce changes by machine and resource
kind, then reread from the Host under the same grant. Changes made by a governed
agent can therefore appear without a reload. Hints do not grant access or carry
inventory contents, and ordinary reconnect reads still recover current state.

### Configuration access and lane deletion

A Host's machine settings (**Settings → Configure → \<Host\>**, or **Machines → a Host →
Settings**, which goes to `/pages/settings/<host>`) are the same shared sections as
Desktop's, on the same Settings page. A signed-in
browser page holds configuration authority for a Host only after an explicit
per-page opt-in: **Enable configuration access** in Settings, or **Switch account**
in a Host lane's usage popover, confirmed in the same dialog, calls
`hosts:settingsAccess`. The adapter (`libs/remote-api/src/settings.ts`) then asks
Control for that Host's grant with `configure: true`, checks that the signed grant
carries it, and reconnects so the Host admits `machine.configure`. If Control does
not sign it, the opt-in is rolled back and the existing lane access is unchanged.
This is Desktop's flow, `enableConfigurationAccess` in
`libs/host-client/src/settings.ts`, over the browser's grant cache.

The opt-in lives only in the control client's memory (`apps/web/src/platform/control.ts`):
it is never written to localStorage, IndexedDB or a cookie, and sign-out, an owner
or client change, a refused cookie and `dispose()` (closing or reloading the page)
clear it. Grants keep their five-minute lifetime and renew only while the page
runs. `hosts:settingsRead`, `hosts:settingsPatch`, `hosts:settingsCheck` and
`hosts:claudeAccount` use the shared `machineSettings` checks: each needs a ready
connection holding `machine.configure` and goes only to that Host, never to
Control, so a secret typed into a setting travels only over the verified Host
connection. `hosts:machineTask` runs reviewed programs in the browser's Host
terminals, as Desktop's `terminals.task` does. Nothing logs settings payloads.

`hosts:archiveLane` uses the shared `laneArchives` client, as Desktop does. The
Host admits `lane.archive` only from the lane's controller, so a reader sees the
lane menu's Archive disabled with “Take control first.” until it takes control.
The Archive page restores and cleans up a Host's archives through
`hosts:archives`, `hosts:restoreArchive` and `hosts:purgeArchive`; This Mac's
archives need Desktop.

Threat note: a signed-in browser session can now configure a Host (change pi
settings and connectors, install reviewed packages, move Claude accounts), but
only after a person confirms the per-page opt-in, and with the same Host
enforcement as Desktop. The Host's admission is unchanged: it grants
`machine.configure` only for a signed `configure` grant, regardless of client
kind, and drops it on an epoch change. A stolen cookie could already request a
configure grant from Control; this change does not widen what Control signs.

### Moving lanes

A Host lane's **Move to…** copies it to another Host, or into another folder of
the same Host, with the same dialog, plan, limits and failure handling as Desktop
([Moving a lane](lanes.md#moving-a-lane)). `hosts:laneMovePlan` and
`hosts:laneMove` refuse a request with This Mac on either end; the dialog lists
only Hosts, since `localLanes` is false. The adapter hands the rest to
`createHostLaneMoves` (`libs/host-client/src/lane-move.ts`): the page downloads
the bundle into memory, checks its SHA-256 with Web Crypto, then uploads it,
chunked at the transfer limit. Desktop makes the same Host calls but stages the
bundle in a private temp file instead, so only the browser's plan adds "The copy
passes through this device, held in memory until it lands." (`nativeFiles` is
false). On a phone the dialog is the compact sheet: machine, folder, one summary
with the size and that note, then Move.

Threat note: a lane bundle holds raw transcripts, Claude ledgers and attached
files, and crosses the browser page that moves it. It stays in that page's
memory, never in storage, the cache or a download, and Control never sees it.
Account invalidation (another owner, sign-out, the page's dispose) aborts the
move and drops it. Both Hosts check the page's grant as for Desktop: export and
import each need `sessions.control`, and a replaced connection or lost
capability fails the move closed.

## Shared pages and responsive shells

The [chat composer](chat.md) shows idle Host prompts immediately, including while a
stopped lane starts. A failed send returns the draft and attachments on either shell.

The browser uses a persistent sidebar only when the layout viewport is at least
900px wide and 500px tall; otherwise it keeps the compact touch shell, including on
a short phone in landscape. The sidebar holds the Phosphor brand, Desktop's sidebar top (`SidebarNavigation`: New, the global page links,
then the **Lanes on** machine scope), the Host lane tree for
that scope (`RemoteLanes`, the same component and density as Desktop's sidebar),
Desktop's sidebar footer (`SidebarFooter`: the machine update row, the account
menu and the Settings gear; the browser has no app row, see
[updates.md](updates.md#surfaces); a phone shows the machine update row at the
top of its Lanes page and of Home), **Install Phosphor** where `installableApp` allows it, and a short note.
There is no Lanes link: the tree is in the navigation, and `/lanes/:machine`
(the lane header's Back, deep links) renders the same list as a page. The browser offers
the same pages as Desktop and no others: `SidebarNavigation` takes no shell
rows, there is no Inbox, and an old `/inbox` link opens Home. A lane
that needs you is marked on its row and in the machine scope, as on Desktop. The
machine scope is the only machine control; the header has none. It offers each
known Host and All machines, never This Mac (that needs `localLanes`), and lives
in the URL, so a choice replaces the location's `machine` (from a lane, it opens
that machine's lane list) and back, forward and deep links keep it. New opens
the New page for the machine in scope, or asks for one under All machines. The
wide header keeps Back and New lane, beside Search lanes and pages.

In the compact shell, Files and Changes keep their lists mounted while reading a
file. Android-style Back dismisses an overlay first, then returns from the file to
its list before traversing route history. Compact Changes shows a wrapping unified
comparison. The expanded browser and Desktop preserve their existing presentations.

The compact presentation's styles are one stylesheet, `styles/compact.css`: its
tokens (the type scale, `--compact-target` 44px, `--compact-header-height`,
`--compact-row-height`) come first, and every rule is scoped to
`html[data-form-factor='compact']` or to a class only the compact shell renders, so
Desktop and wide browsers never match it. A component whose compact variant would
need a pile of such overrides takes it from the compact shell instead (Settings'
`compact` prop, the no-models notice's `useCompactPresentation`).

A phone has four tabs (`shell/compact/BottomTabs.tsx`): **Home**, **Machines**,
**Library** and **Settings**. `/` and `/lanes` open Home, the shared Home board
(`features/home/HomeBoard.tsx`, also Desktop's All machines home): every
machine's lanes in Needs you, Working and Recent, each row the Host's
`RemoteLaneRow` or This Mac's lane preview, labelled with its machine and
folder. Home's Needs you also lists each reachable Host's own asks (CLI and
machine asks, not lane-bound ones, which show once as their lane needing input) as
rows that open the same Review as Settings → Agent. Home and Settings → Agent read
them through one query (`features/agent-control/approvalQuery.ts`): on focus, on the
machine's approvals change, after a decision, on a reconnect (a new connection reads
again and never shows the old connection's list) and every 30 s while Home or that
Settings section is open. A read is sent only on the machine's current connection, and a
reply that lands after its connection, a newer read or a change of the client's owner
(`clearCompactUi`) is dropped. A failed read keeps the last list with a quiet "Could not
refresh requests" marker. An ask leaves the list and the badge at its expiry, whether or not
a read succeeds. An open Review is held outside the board, so a refresh that drops its ask
leaves it open; when the ask expires it says "This request expired." and disables Approve.
A Review belongs to the connection its ask was read on: it closes when that connection goes,
and a decision checks it again before each send. Over every machine's
lanes, a Host that is not connected is named, since its lanes and asks cannot be
read. The Home tab badges what Needs you counts: lanes that need you plus machine asks. Machine chips under the title
scope the list to one machine's `/lanes/:machine` page, the same Host lane tree
as the sidebar; they appear once there are two machines or one is chosen.
Library is Skills, Routines and Artifacts behind one segmented switcher, and
reopens the last of them. A floating **New lane** button sits above the tabs on Home only: it opens the New page on the machine in view, else the last
machine you looked at, else the first that can start a lane, and the start
page then offers that machine's last folder. The tabs and the button give way
to a lane and to the New page, which have their own Back. Install Phosphor is in
Settings → App installation. This memory (the last list, machine and Library
page) is per document and holds only opaque IDs; sign-out clears it.
`Platform.formFactor` controls presentation only, so only primitives
(`components/`), `platform/` and the shells (`shell/`) read it; the
`phosphor/form-factor-in-layout` lint rule refuses it in features, navigation and
stores. A phone and a wide browser therefore get the same features, and every
Desktop/browser difference is a capability listed in `platform/Platform.test.ts`.
`platform/surfaceParity.characterization.test.tsx` checks that a Host lane's menu,
its Session options and Settings match on Desktop, in a wide browser and on a
phone. A shell passes layout down instead: the phone's lane header carries the
lane's controls (`ChatView`'s `laneControls`), and a list beside its detail, such
as a Host home's Files pane, is the `ListDetail` primitive, one at a time on a phone.
`localLanes`, `nativeFiles`, `nativeImageClipboard`, `fileEditing`, `splitPanes`, `localBrain`
and `hostTrafficLog` remain false in the browser at every width. Modal/menu placement adapts without
enabling pane controls. A Host lane's Files edits at both widths, in Monaco when wide and in a
plain text field on a phone, which Monaco does not support
([files](files.md#remote-lanes)); `formFactor` picks the editor in a primitive
(`FileTextEditing`), not the feature. Brain shows a Host picker when its deep link opens without a selected Host.
The compact shell offers a Brain tab when a Host advertises Brain. At both widths,
the browser uses the selected Host and refuses direct Desktop `brain:*` IPC; it
never invokes a local memory service. Desktop retains
its native sidebar and local workbench.
Below 900px a lane has one header bar: Back to its Host's lanes, then the lane
title with "Host · Controlled by you" under it while this browser holds the lane,
"Host · Connected" while it reads it (and the pane, when not Chat). The title
opens the lane menu, a bottom sheet (`ActionSheet`) that switches Chat, Files,
Changes, Artifacts, Subagents (with the active count and any attention or unknown
status, as Desktop's Subagents button badges it) and Terminal, then the lane's Session options (the same
list as Desktop's top bar, [chat](chat.md)), then its shared actions, the same
list as every Host lane row's menu without Open (see below), then New lane on
that Host. A lane with a PR shows the shared [PR status button](lanes.md#active-lane-header)
(a 32px pill with a 44px hit-slop) on a row of its own under the title, so the
title truncates on its own width and nothing draws over it; a lane with no
links has no such row. The pill opens the PR inspector without opening
the lane menu: on a phone a full-height bottom sheet with segmented sections,
Track and Hide in its overflow sheet and hand-offs that draft into the composer.
Wide headers use the same control after the title, with Desktop's anchored
popup. Both use this Host lane's repository identity, not the machine filter,
and share repository refreshes with visible groups. Track and Hide write through
the Host lane's pi only while this browser holds a running lane
([Lanes](lanes.md#which-prs-belong-to-a-lane)).
The [Slack thread links](lanes.md#slack-thread-links) follow the PR button in
both headers once the lane's transcript mentions a thread.
A confirmed action closes the sheet; a refusal stays to say why.
At both widths the lane's chat mounts when the lane first shows Chat (a pane opened
directly mounts no transcript) and then stays mounted, hidden and inert, under the other
panes, as Desktop's chat stays under a global page: Chat → Changes → Chat returns to the row the
reader left, or to the tail while it was following, through a reconnect too. A lane opens
on its latest turn, and another lane does not inherit the place
(`apps/web/e2e/scroll-memory.spec.ts`). While covered, its transcript holds the rows it
showed and catches up when Chat returns (`useShownChat`); its rows read the transcript's held
tools, not their own subscription. Its composer, status strip and fork picker are unmounted, so no menu they portal outlives the switch; the draft is kept.
A phone's Chat reads as a messaging app's (`composerChrome: 'sheet'`, see
[chat](chat.md#composer)): tool rows are single filled lines that open in place,
the composer is one card whose options sheet holds the model, thinking, Swarm,
context, Rules, Continue and Subagents, running agents are one line above it
(nothing when idle), a lane with no models shows one line with its sign-in
remedy just above the composer, never over the transcript, and a table has a
touch copy button. Wide browsers and Desktop keep their layout.
There are no tabs, machine filter or pane tab strip inside a lane. A
reader sees the locked composer at both widths, as on Desktop ([chat](chat.md#remote-lanes)).
Wider browsers keep the pane tabs, whose Subagents tab carries Desktop's badge and which end with the Session options button, and the control row
above the transcript (the machine chip only, for a reader); their header reads Back, the machine chip, the lane's
read-only branch, the title and its PR links, as Desktop's top bar does
([UI shell](ui-shell.md#top-bar)). The branch menu is Desktop's, on This Mac's
service lanes only.
History and popstate encode Host/lane identifiers, not filesystem paths. Missing machines, unavailable
capabilities and offline reads have explicit states; they never fall back to
This computer. Reading a lane does not acquire control. The real Host-backed
composer, controller controls and approval sheets are reused.

Machines, Skills, Routines and Artifacts are remote-only. Aggregate routines
preserve partial-state warnings and deduplicate qualified IDs. The Routines
machine picker offers All machines and each Host; New under All machines asks for
a Host. Incomplete
artifact aggregation reports an error rather than a misleading complete list.
A Host lane's Files is Desktop's Files pane: with control and the Host's write
access it edits, saves with the revision it read, creates, renames and trashes;
it downloads files up to 100 MB and previews images, video and audio up to 50 MB
from their bytes ([files](files.md#remote-lanes)). On a phone the tree and the
file are separate screens, and a file reads coloured by its language, scrolled to
the line a chat link names, until Edit. Changes' HEAD/working-copy comparisons
and a Host home's Files pane are read only. Like This Mac's viewer, a file offers Copy but
no chat code-block actions (Open as artifact, Run in terminal). New lanes and existing
lane composers accept any file, as Desktop's Host lanes do: images go inline and
other files upload to the Host before the prompt, which names their Host path. A
reload drops a pending attachment. Clicking a pending image opens the shared
canvas annotator, independent of native file editing. On a phone it fills the
screen with a touch toolbar, undo, Done and Cancel; drawing never scrolls the
page. The flattened PNG replaces the chip (or is added beside it), with editable
layers kept only in memory. Clipboard image read/write channels are browser-local,
never Host requests: image copies use PNG, converting other formats on a canvas;
clipboard reads are best-effort and report refusals or an empty image clipboard.
Wide browsers keep right-click copy. Phone images use a long-press sheet without
right-click hints. The browser lightbox and that sheet offer Copy image where
the API exists (permission is still browser-controlled) and Save image, an
original-byte download served as an octet stream, never navigated to as content.
Where the client has the optional `window.phosphor.device` port (the phone app's
realm; never Desktop or the PWA), saves without `nativeFiles` (`saveToDevice`) and the
long-press tick go through it instead: the Expo share sheet and native haptic.
The app stages saves in a private OS-evictable cache, keeping the existing Host
transfer and bridge byte limits. Returning from that native share sheet does not
replay the save. If the sheet is unavailable, the phone reports that it cannot
save the file.
The lightbox reserves space below the image for those actions, so they never
cover image content. Expanded-browser attachment Remove controls keep their
visible hit area; phone Remove controls sit beside the annotation thumbnail.
The start screen's Repository menu offers Add
folder on MACHINE…, which opens Desktop's Host folder browser: it lists, creates
and adds folders under the Host's home over the same Host connection
(`hosts:listFolders`, `hosts:createFolder`, `hosts:addRepository`, through
`libs/host-client/src/repository-management.ts`). Host terminals work:
lane shells and the Machine page's shell
([terminal.md](terminal.md#machine-shells)), plus plain provider sign-in. Host
machine settings, including provider installation and Claude accounts, work after
[configuration access](#configuration-access-and-lane-deletion). Editing skills,
artifacts and attachments in place, and This Mac's settings, are unavailable. Attention reaches the shared notification drawer
and, with permission, native notifications while the app runs ([below](#notifications)). A Host's
registered repositories open read-only from the top bar's Files pane on that Host's
home (no lane open).

`PageShell` owns each page's single heading, actions and close behavior;
`PageBody` supplies the shared width, gutters and scrolling for Machines,
Artifacts, Skills, Routines and Settings. `SidebarNavigation` (through
`PageLinks`/`NavigationItem`) supplies the same New row, global-page labels,
order, row presentation and Machines-row activity on machines outside the scope
in both clients. The footer's Settings gear opens the Settings page for the
machine in scope; the account menu offers Machines, Settings and Sign out. It
shows no keyboard shortcut, because the browser does not install Desktop’s
app-wide shortcut set (`appShortcuts`), and no Cancel while signing in (`cancelSignIn`).

`CompactApp` takes its platform pair: the browser's (`COMPACT_PLATFORM`,
`WIDE_BROWSER_PLATFORM`) by default, or the phone app's (`EXPO_PLATFORM`,
`EXPO_WIDE_PLATFORM`). The phone app's page installs nothing and asks no
notification permission (its native side owns both), offers Cancel while a sign-in
waits on the system browser, and declares `deviceSettings` for its own device
section; it admits no terminal and no Host configuration (`terminal`,
`machineSettings`): a lane lists no Terminal pane, a Terminal route says terminals are
not available, and a `!command` is refused with its draft kept. It shows model-authored HTML and SVG (artifacts, ` ```html `
blocks, Host files) as escaped source, with no Blob, frame or staging request
(`htmlPreview`). Machine management (add, rename, reach, remove) needs only
Control, not `machineSettings`, so the phone app keeps it. `dismissTopLayer()` in
`components/Modal.tsx`, exported from `@phosphor/client-ui/compact`, closes what Escape would close, for a Back that is not a key,
including an extension's select, confirm, input or editor dialog.
The Settings page frames Desktop's `SettingsSurface`: the same search field, section
navigation and sections, listed by platform capability
([settings](settings.md#sections-and-capabilities)). The browser shows Appearance,
Lanes, Phosphor account, Notifications, App installation and About, then **Configure** with the Host
machine settings of each known Host; it lists no This Mac sections. Lanes has no
"own branch" switch there (it needs `localLanes`): a Host lane always gets its own
worktree. Voice needs `localVoice`, which the browser lacks. With no Host to
configure, a **No machine to configure** notice links to Machines. Leaving the page
while a Host's settings draft is unsaved asks first, as closing Desktop's dialog does;
the browser's Back button is not intercepted.

### Palette and find in chat

**Search lanes and pages** in the browser header (wide, and on every phone tab
beside the bell), phone Settings' title row, which stands in for that header, and
the phone lane header opens the shared command palette. On a phone it fills the screen, with
its focused input at the top and touch-sized results below. It is a lane picker: with
no query it lists the twelve lanes to look at first, across every Host: needs you, then
working, then the most recently updated (`compareLaneUrgency`, next to `hostLaneUrgency`;
not Home's sections, which cap Recent). A query searches every Host's lanes by title,
machine and folder before rendering at most twelve matches. A lane row is its title,
with machine · folder and a Needs you mark (`hostLanePaletteRows`). It also offers Home,
Machines, Skills, Routines, Artifacts, Settings, a new lane in each Host folder,
Add folder on a writable Host and theme choices. Settings, Skills, Routines
and Artifacts keep the machine in scope; Machines opens the account-wide list.
Native workspace, pane,
feedback, rewind and keybinding commands require their Desktop capabilities.
Desktop's palette keeps its own order, commands first, and names a Host's lanes
"Open lane: …".

Wide browsers take Cmd/Ctrl+K when the page receives the key event. Reserved
accelerators that never reach the page remain browser-owned. Phones use the button.
This does not install Desktop's app-wide shortcut set (`appShortcuts`).
**Find in chat** in Session options (the phone lane sheet or wide pane-tab menu)
opens the transcript's existing FindBar, switching back from another pane when
needed. Reading and finding do not take lane control. A phone's bar spans the
transcript with touch-sized previous, next and close controls; Enter steps
forward. Wide browsers also take Cmd/Ctrl+F only when focus is in
the visible transcript, leaving browser find elsewhere untouched.

### One lane row, list and menu

The browser's navigation and Lanes page and the machine page's lane preview
render Desktop's Host lane components, not copies (Host home shows the
[orbit](#host-home-orbit) instead; [Lanes](lanes.md#remote-lanes) owns their
rules):

- `RemoteHostLanes` lists a Host: pinned lanes first under Pinned, then one
  `RemoteRepositoryGroup` per folder in the Host's order, and lanes whose folder
  left the Host in an explicit unavailable-folder group. A ready Host with no
  folders offers Add folder on MACHINE…. Each folder header has Search lanes,
  Workspace options (Select all lanes, Select merged lanes, Collapse lanes, Move
  up, Move down, Remove from MACHINE, Add folder on MACHINE…) and New lane in
  the folder, which opens the start composer with that folder chosen. Pages
  pass `density="page"` for touch-sized header buttons.
- `RemoteLaneRow` is the one Host lane row: title, elapsed time, worktree,
  branch, PR beads, marker and activity, as on Desktop. Unread attention is not
  labelled as a request for input, and a stopped process is not presented as a
  task result. A tap opens the lane through the browser's history. Right-click,
  the ContextMenu key, Shift+F10 or a touch long-press (one short vibration
  where the device can) opens its menu; below 900px the menu is a bottom sheet
  titled with the lane.
- The menu comes from `laneActions`, the same items and hints Desktop
  shows. Archive, Rename and Stop need control (“Take control first.”); Archive
  also needs `workspaces.write`. Rows carry This Mac's select box
  (`LaneSelect.tsx`), and bulk Archive is the shared bar and confirm
  (`RemoteBulkDelete`).

### Host home orbit

`RemoteWorkspacePage` composes the complete remote start page in both clients:
the Host's orbit (`HostHome`, `HostOrbit`), the greeting and the composer. The
page has one scroller, as wide as the page, so its scrollbar sits at the window's
edge. On Desktop and a wide browser the orbit, greeting and composer are centred
together; a phone keeps the composer at the bottom and centres the orbit above it.

The orbit is the beacon drawn large: one dot per lane on its shell, clockwise from
twelve o'clock in the order a person should look (needs you, working, unread,
live, then the rest, newest first within each; `orbitLanes.ts`). Dot colours are
the sidebar's: warning for needs you, accent for working, success for unread and
a success ring for live. The ring holds 48 dots; older quiet lanes drop off it
but still count. At rest the centre reads the one number that matters (what needs
you, else what is working, else what is unread, else "All quiet") over the other
counts; hovering or focusing a dot shows that lane's marker, title and state
there instead, and the machine's name sits under the ring with its connection
state while it is not ready. The orbit turns only while a lane is working, and
reduced motion stops it. A mouse click opens the lane. A touch has no hover, so a
first tap previews and offers Open, and a second tap on the same dot opens it.
Each dot's target tiles the ring, up to 44px, so a crowded ring's targets shrink
rather than overlap.
The ring is one tab stop: arrows walk it and wrap, Home and End jump to its ends,
Enter opens. It does not list lanes or offer their menus: the sidebar, or the
browser's navigation and Lanes page, does. While the lanes load the centre says
so; a Host that cannot be read says why; a ready Host with no folders offers Add
folder on MACHINE….

The page's input is `StartComposer`, the one new-lane composer This Mac uses too
([remote creation](remote-desktop.md#machine-context-and-lane-creation)).
`RemoteStartView` supplies the Host target: it validates remembered
repositories, usable model choices and submission receipts. New without a
machine in the URL is pinned to the scoped machine described above; with no
Host at all it asks for one. An explicit missing Host never silently
switches. Model precedence is the same as Desktop's
([lane creation](remote-desktop.md#machine-context-and-lane-creation)): the last
valid choice, then the Host pi's own usable default, then the first usable
catalogue model; the browser has no This Mac default to fall back on. At every
width the model and thinking pickers are the lane composer's own split chip and
searchable model menu, which a phone opens as a bottom sheet, and the chip's
tooltip names the rule that chose the model ("Using this Host’s default
model."). No cross-device preference sync is claimed. Isolation changes are memory-only in the browser,
preserving native preference persistence. Above the input sit the machine,
repository and isolation row; under it, the hints line and at most one note (a
warning, the connection it waits for, missing control or missing repository).
The composer keeps its field across reconnections to the same Host, locked while
it waits; only the model picker restarts with a new connection.

Both clients use bundled Inter and the same tokens. The shared loading surface
appears during browser account initialization, with explicit sanitized recovery;
fonts settle with the same bounded readiness as Desktop before feature views
mount. Phone type follows the iOS Dynamic Type scale (body 15px, large titles 28px)
through the compact `--text-*` tokens; wide screens and Desktop keep compact
desktop density. Borderless phone controls are 44px; drawn ones (buttons, pills,
the composer's Swarm and model chips) stay 32px tall with a transparent 44px
hit-slop (`.hit-slop`), and text-entry fields are 16px. A phone page header
keeps its actions beside a large title while they fit.

The shell follows the on-screen keyboard. `useCompactViewport` sizes it to the
visual viewport (`--compact-height`, `--compact-top`), which is all iOS resizes;
the viewport meta's `interactive-widget=resizes-content` makes Android resize the
page itself, so nothing pans under the keyboard. A lane, the start page and the
tab bar end above the home indicator (`--compact-safe-bottom`), and that inset
gives way while a keyboard covers it (`--compact-keyboard`). A pinned transcript
stays on its last message as the keyboard opens. Notices span the phone under
the lane header, below the status bar. Every rule reads the system insets through
one token per side (`--px-safe-top`, `-right`, `-bottom`, `-left` in
`styles/safe-area.css`, each its `env(safe-area-inset-*)`), never `env()` itself.
The phone app's Android view already pads its WebView by the system bars and
cutout, so its realm sets the tokens to `0px` and no inset counts twice
([mobile README](../apps/mobile/README.md#packaged-realm-transport)).

On a phone the composer is the shared card at touch spacing (`client-shell.css`):
the field, one control row and the readout strip each keep clear space, no
control sits on the card's border, and Continue is hidden while it cannot act.
A lane's field grows a line at a time to three lines, then scrolls itself,
following the caret, so the line being typed stays on screen and the transcript
keeps the rest; text scrolled out of view fades at the field's edge. The start
page's field, and any field beside a keyboard that leaves little room, stops at
a third of the visible height. A streaming placeholder names only what a soft
keyboard can do.
Each page scrolls in one place: a lane's transcript, or the remote start
page's intro above its composer, which is never a scroller of its own. A menu
that opens upward (`/`, `@`, model, thinking, readouts) is a bottom sheet
lifted above the box it opened from, so it never covers Send.

### Artifacts

Host lane artifacts offer Preview, Code and, with multiple versions, Diff at every
width. A wide browser uses Desktop's Monaco diff; a phone wraps added and removed
lines in one column, with +/− markers. Large unrelated versions compare as one
replacement to bound the work. Write into workspace and open in Files uses the
Host lane's editing path: it needs control and `workspaces.write`, carries the
file's read revision, and explains a refusal. Stored library artifacts remain
read-only. On a phone View, Version and Download source stay visible; Copy source,
Copy reference and Write in Files share the Artifact actions bottom sheet.
Download source saves the shown version's raw author bytes as an octet-stream
attachment, including standalone `.html` and `.svg` files; opening those files
runs outside the preview sandbox. Browser PDF export is omitted: printing model
HTML safely needs the artifact's own origin, which only Desktop supplies.

HTML/SVG previews use revocable Blob URLs, an empty iframe sandbox and a leading
restrictive document CSP. Scripts, network, forms and authored navigation are
refused. The parent permits only `frame-src blob:` for these previews and blocks
app embedding with `X-Frame-Options: DENY`. Its CSP omits `frame-ancestors` because
WebKit inherits that restriction into otherwise valid Blob previews. Desktop's
artifact/file protocols and scripted artifact behavior are unchanged.

### Host file previews

A Host file's image, video and audio previews are Blob URLs too, which is why the
app's CSP has `img-src … blob:` and `media-src blob:` and nothing more. The threat
is Host-controlled bytes running in the app's origin. A blob URL inherits the
page's origin, so the bytes are typed from a fixed table by extension, never by
the Host or by sniffing (`libs/remote-api/src/file-bytes.ts`). The Web effects in
`apps/web/src/platform/browser-effects.ts` create the URLs. These are only ever the source of an `<img>`, `<video>` or `<audio>` element, none of which runs
script. SVG stays on the sandboxed text path above, a PDF is never embedded (an
unsandboxed same-origin frame would hold Host bytes), and a preview blob is never
navigated to or opened in a window. Each is revoked when its file closes or
changes, and all of them on sign-out. `blob:` adds no network source: the page
made every blob it can show.

## Notifications

The header's bell counts new notices on every top-level phone tab and in the wide
browser header. On phone Settings it shares the page's title row instead of adding
a second header, leaving room for the configuration panel. It opens Desktop's
right-hand drawer on a wide screen, or a
full-height bottom sheet on a phone; the four tabs are unchanged, with no Inbox
tab. Host receipts expand in place; Open lane, View changes and Retry close the
sheet after navigating without marking other notices seen. The wide drawer stays
open, as on Desktop. Warnings, errors and openable notices use the same store
as Desktop. Mark all seen, Earlier/Clear, aging and the 50-entry cap are shared.
Notices are memory-only; reload or account loss clears them.

**Settings → Notifications** is device-scoped (`notificationPermission`: true in
the browser at every width, false on Desktop, where the OS owns permission).
It shows On / Off / Blocked, Turn on notifications, and Send a test notification.
Blocked permission points to the browser's site settings. While permission is
undecided, the drawer offers one quiet Turn on row. Only that gesture requests
permission; startup never prompts. The test action deliberately works while
visible; clicking it focuses the existing page without leaving Settings. On iPhone,
native notifications require Home Screen installation.

`app:notify` is browser-local: only a hidden page with granted permission may
call `ServiceWorkerRegistration.showNotification`, never `new Notification()`.
Unlike Desktop, it resolves **false immediately after attempted delivery**:
browsers cannot keep the invocation alive until a click. The worker routes clicks
independently, focusing an existing same-origin page or opening one, then opening
the Host lane (and optional PR inspector focus) through normal Host admission.
New worker handlers take effect after its waiting update activates (close all older
app tabs); updates never force activation or reload over a draft.

PR change notices reach the browser too: the shell attaches the same
`stores/prTransitions.ts` watch as Desktop while signed in, for PRs its Host
lanes own, with the same baseline and silence rules ([Lanes](lanes.md#change-notices)).
They land on the toast and in the drawer, and while the page is hidden go to the
worker with the stable `pr:<prKey>` key and their Host lane route, so a newer
change replaces the notification and a click opens that lane with its PR
inspector on the PR. Their native text is the PR number, a fixed word for the
change kind and the machine label (`prNativeNotice`): no branch, repository,
check or reviewer name, and no lane title.

Host attention follows Desktop's rule: only a lane no visible page shows gets a
native notice, even if the receiving page is visible elsewhere. The worker checks
all same-origin window clients before delivery. Desktop and browser share
`attentionNotice` in `libs/shared/src/notifications.ts`: title `machine · lane`,
body receipt facts only, never reply excerpts, repository/branch names or paths.
The same module owns stable `phosphor:lane:host:lane` / `phosphor:pr:prKey` tags
(or an explicit stable key), identifier-only click data and route construction,
for page delivery and Web Push. Updates replace the native notice.
Names can still reveal projects on lock screens. No lane data is cached by the
worker. Physical Android/iOS notification delivery and clicking remain device
acceptance, not a headless guarantee.

### Web Push

While the app is closed, or the browser has suspended it (Android freezes a
backgrounded PWA quickly), each Host pushes the same lane attention itself. The
device registers with each Host over the verified Host connection
([protocol](remote-protocol.md#web-push)); Control stores nothing, and the opt-in
is per device: the browser's notification permission is the only switch.

A worker registration holds one push subscription, bound to one VAPID key, and
every Host has its own key, which never leaves it. So `apps/web/src/platform/push.ts`
registers the app's own `/sw.js` once more per Host, at scope
`/push/<clientId>/<hostId>/` (`apps/web/src/push-scope.ts`), and subscribes each
scope with `userVisibleOnly` and that Host's announced key. Both ids are UUIDs from
Control's session and directory, never a Host-supplied value, so there is at most
one scope per directory Host (32). A push scope controls no page: its install,
activate and fetch handlers do nothing, so it never precaches, never deletes the
caches older tabs still use and never claims a client. The `/` registration keeps
its update flow unchanged.

The registrations are reconciled from state, at most twice a second, when Hosts
change, on focus, on visibility and on the Permissions API's change event. With
permission granted, a signed-in account and the app's own worker present (a dev
server has none, so nothing registers), each ready Host that announces
`webPushKey` and grants `sessions.read` is subscribed and then registered with
`notifications.subscribe`, again after every reconnect; a subscription made with
another key is replaced. Losing the permission, a Host leaving the directory or no
longer announcing Web Push, a sign-out, another account's scopes and unknown push
scopes (stale cleanup on every start) are removed: the device tells the Host when
it is reachable, unsubscribes, then unregisters the scope. Unsubscribing makes the
push service refuse that Host from then on even if the Host never heard of it.
Closing the page, disposing the adapter (as a start that failed offline does), an
account not yet known and an unknown directory keep them. Only a definite sign-out
removes them all: Control refusing the session, or signing out here or in another
tab.

A push is parsed with the shared contract (`parseWebPushPayload`) and shown through
`pushNotice`, the page's own notice and tag, so a page notice and a push for the
same lane replace each other: a tag belongs to the origin, not to the registration
that showed it, and Chromium and Firefox replace across registrations. While any
same-origin window is visible, the push shows nothing: that page already has the
attention. Clicks follow the routing above and open the lane in the app's scope,
never a push scope.

The payload is encrypted end to end to the device (RFC 8291). The push service
sees timing, size and the endpoint only. Lane titles and the machine label can show
on a lock screen; Android's own sensitive-content setting applies. A Host makes
outbound HTTPS only to the allowlisted push services. iOS delivers Web Push only to
the installed Home Screen app on iOS 16.4 or newer, and push to more than one
registration of one app is unverified there.

## Installation

The manifest supplies separate regular and Android `maskable` icons at 192px
and 512px. Maskable icons have an opaque, edge-to-edge graphite background;
the beacon fits inside the central 80%-diameter safe circle, so Android can apply
its launcher shape without a white surround or clipping the mark. iOS uses a
separate opaque 180px Apple touch icon and applies its own rounded corners.
All are generated from the canonical Desktop SVG with
`node tools/scripts/generate-icons.mjs --web-only`; no second logo is maintained.
Existing installations may keep an OS-cached icon; reinstalling after deployment
can be needed to see the new artwork. Headless checks verify the served pixels
and manifest, not a physical launcher's appearance or refresh timing.

**Install Phosphor** is available on sign-in, in navigation and in **Settings → App
installation**, each where `installableApp` allows it; a client that cannot be installed
shows neither the offer nor the iPhone sign-in note.
When the browser supplies a deferred install prompt, the action opens it once and
shares the pending state across entrypoints. Accepting the prompt is not reported
as completed installation; the browser's `appinstalled` event or a standalone
window establishes that. No automatic prompt is guaranteed or forced.

Otherwise the action shows instructions: Android Chrome's Install app/Add to Home
screen, iPhone/iPad Safari's Share → Add to Home Screen (Open as Web App if offered),
and desktop browser installation options. A standalone window hides the install
action. On iPhone an installed app may need its own sign-in. Installation adds no
native Desktop capability, background push, offline Host access or public tunnel.
Physical Android/iPhone installation and OS behavior remain separate acceptance
from synthetic install-event tests.

## Memory and offline behavior

Composer drafts and image blobs are bounded, owner-scoped memory, including
canonical remote-session tuple keys. Reloading does not restore those drafts.
The adapter persists only the theme preference and the device's lane and branch
prefs (`app:setLanePrefs` / `app:setWorktreePrefs`, browser-local: the shared
`LanePrefs` fields, the worktree switch and a branch prefix of at most 64
characters, edited under Settings → Lanes and read back by the one prefs read
at start), each normalized to its allowlisted fields and read back only when
small, never credentials, transcripts or draft contents. Those prefs apply to
every Host's lanes started from this browser. It also keeps the sidebar's Host
lane order and collapsed Host folders (`app:setSessionOrder` /
`app:setCollapsedWorkspaces`, browser-local: `host:` keys only, at most 500 of
each, malformed entries dropped), as Desktop does. Those two are owner-scoped
records: storage also holds an owner tag (`phosphor.web.owner.v1`), the hex
SHA-256 of `phosphor.web.owner.v1\0` plus the Control user id, never the id, an
email or a token. Until the first session read after a load names the owner, the
prefs read withholds them (and waits for that check once it has started). The
same owner keeps them across reloads; another owner, a signed-out load, sign-out
and an unknown owner (no platform crypto) clear them, and the tag is rewritten,
or emptied when signed out. When a different account signs in while a tab is
open, the tab reloads, so nothing from the previous account carries over; until
it does, the owner-scoped writes are dropped, and it reloads at most once. An
unsent draft is lost on that reload, since drafts never persist in the browser. Browser font changes
last until reload. Owner loss also clears remembered creation targets/model
choices and resets browser isolation.

The production service worker caches anonymous shell/static resources only.
API routes, OAuth callbacks, Host requests and non-GET requests bypass it.
Navigation is network-first with an anonymous shell fallback; navigation responses
are not cached. When the session check is unreachable at launch, the page starts
anyway and the sign-in screen says it can't reach Phosphor and is retrying (on the
directory poll and on resume), not signed-in content or a claim that the account
is signed out. If the shared shell itself cannot load, the bootstrap shows an
anonymous recovery message and Retry. Hashed asset caching is bounded. Updates do not force activation
or reload over an unsent draft. Offline shell availability is not offline Host
access or successful authentication.

### Sleep and reconnection

A dropped Host connection retries with jittered exponential backoff: 1 s,
doubling to 60 s, and at least 30 s after a rate limit
(`libs/host-client/src/retry.ts`). A phone that slept comes back with that
retry far away. So when the page becomes visible, returns from the back-forward
cache or comes back online, the adapter wakes every connection before it
re-reads the account and machine directory:

- A connection waiting out its backoff retries at once, except through a rate
  limit.
- A connection that still looks open is pinged. If no pong arrives within 8 s,
  it is replaced.

Directory heartbeats count only while the directory is fresh (two 30 s polls).
A directory that went stale while the page slept cannot mark a Host down.

While a Host is connecting or reconnecting, the UI keeps what it showed and
says what it waits for. Nothing typed then could be sent, so no field takes input:

- The lane list keeps the last-known lanes under a spinner note,
  `Reconnecting to <machine>…`. Their rows hold actions until the Host is ready.
- An open lane stays mounted, transcript and draft included. Its composer is
  locked (dimmed, `aria-busy`) under the same note, and the lane header holds
  its control buttons. It is never shown as read-only.
- Landing on a lane before its Host answers shows one loader that names the
  machine (`Connecting to <machine>…`), not an empty screen. That includes a
  machine the directory lists but the Host snapshot does not have yet: a lane
  says it is unavailable only after a completed read, the directory's without
  its machine or its Host's without the lane.
- A Host read that fails after one succeeded (the phone app's broker answers
  none in the background) keeps the last-known list; only a first read that
  fails says the Hosts could not be read.
- The start screen locks its field under the same note, and its model chip reads
  `Connecting…`. It does not ask to connect a machine that is on its way back.

The first attempt says `Connecting`, a retry `Reconnecting`, in the notes
and the machine chip alike (`connectingTo` and `connectionLabel` in
`stores/remoteLanes.ts`). Only a Host that is down replaces
these with an instruction.

The compact shell (a phone browser, a narrow PWA, the phone app) says it once.
A slim pill floats under the header while a Host in view (the lane's, the
listed machine's, or any on Home and the pages) is on its way back, naming it
(`Reconnecting to <machine>…`, or `… to 2 machines…`), and is gone once it is
(`CompactReconnecting.tsx`). It appears after a 400 ms beat, so a wake whose
Hosts answer at once never flashes it, and it moves nothing below it. There the lane composer's note and the
machine list's note give way to it; the lane header's machine line still reads
`Reconnecting`. A lane that is not open yet and the start page keep their own
waiting screens. A wide browser and Desktop keep the notes.

## Build and deployment

`npm run web:build` produces `apps/web/dist`; `npm run typecheck:web` checks the
browser and worker separately. Root unit selection includes Web and shared UI.
The build rejects Node, Electron, session-runtime and fixture dependencies.
The combined Control image has separate site, Control and Web build stages and
keeps `/` and `/guides/` on the site origin. The app uses
`phosphor-app.saccolabs.com`; `PHOSPHOR_BUILD_SHA` identifies its shell cache.

`npm run test:e2e:web` runs Chromium and WebKit against the production bootstrap
and a separate authenticated fixture that maps only socket transport to a disposable
real Host. It exercises cookie/CSRF boundaries, Host proof, control/send, owner cleanup,
resource isolation, hostile previews and app-framing refusal. Responsive coverage
captures shared pages at 360/412/768/1440px in both themes, verifies Inter readiness
and containment, and sends a first-prompt document's Host path.
`reconnect.spec.ts` holds the Host unreachable (`holdHost`) and checks that the
lane, landing, start and lane-list screens wait, locked and labelled, at 400 and
1100px, then that the lane unlocks with its draft once the Host answers.
Auth/database/pi are synthetic. See [the harness contract](../apps/web/e2e/README.md). The browser job is
required by CI; `npm run validate` includes it unless `SKIP_E2E=1`. The combined-image
check also verifies app/site Host-header routing, manifest, worker and API headers.

### Gated production rollout

Deploying the image alone does not enable browser sign-in. Deploy Site reads the
repository variable `PHOSPHOR_WEB_ENABLED`: unset/empty defaults to `false`; only
literal `true` or `false` is accepted otherwise. An invalid value fails before
publishing or deploying. The validated value gates both the site build's
**Open the app** link and the runtime Web overlay. The link goes only to
`https://phosphor-app.saccolabs.com/`, never to a sibling-origin auth endpoint.
The app itself initiates same-origin sign-in. Default site builds hide the link,
so absent app DNS does not expose a broken entry point.

The Docker argument `PHOSPHOR_WEB_ENABLED` is public, boolean and used only by
the Astro build as `PUBLIC_PHOSPHOR_WEB_ENABLED`. Browser credentials are never
build arguments. `PHOSPHOR_BUILD_SHA` still identifies the Web shell cache.
Runtime configuration and key handling are described in
[Control deployment](control-plane.md#image-and-deployment).

Before an operator sets the repository variable to `true`, separately verify:

- Verify the Web migrations'
  (`20261014120000_control_web_clients.sql`, `20261124120000_control_durable_auth.sql`)
  content, permissions and hosted ledger mapping using the
  [activation runbook](#repeatable-activation). Do not replay an already installed
  schema. The deployment workflow does not apply migrations.
- Allowlist the app's `/api/auth/callback` URL including its state query in
  Supabase, and verify the real GitHub OAuth flow. Do not initiate OAuth from
  the marketing site's origin.
- Provision app DNS and HTTPS/tunnel routing to the same Control service on
  port 5015, preserving the app's **Host** header (Forwarded-Host is ignored).
  Keep the marketing origin routed to the site.
- Configure edge authentication-header rules for **both** origins: overwrite
  `x-phosphor-edge` with the configured edge secret and preserve trusted
  `cf-connecting-ip`. Do not add CSP `frame-ancestors` to app static responses;
  WebKit inherits it into Blob previews. Preserve `X-Frame-Options: DENY`.
- Supply the `CONTROL_WEB_SESSION_KEYS` repository secret in the strict format
  in [Control deployment](control-plane.md#image-and-deployment). Its existence
  alone does not activate Web.
- Install a browser-capable Host that admits the exact app Origin, and verify
  physical Pixel/Android installation, OAuth, device Tailscale reachability,
  local-network permission, Host proof, send/control and sleep/reconnect.

These are external rollout gates, **not established by repository or headless
checks**. No production deployment or physical-device acceptance is implied.
After rollout the enabled-only anonymous smoke checks app root, manifest, worker,
no-store/framing headers and unsigned session denial, and distinguishes app
routing from site `/` and `/guides/`. It does not start OAuth or store cookies.

To disable, set the variable to `false` (or unset it) and run the guarded deploy
again: it rebuilds the site without the link and applies the base Deployment,
omitting all three Web variables. It does not delete live keys or revoke
already-issued Host grants. The regular exact-head CI, environment and hold
checks still apply to enabling, disabling and key rotation.

### Repeatable activation

This is an operator runbook, not an activation command. The repository helper
only inspects Auth configuration and optionally appends one redirect pattern.
It never enables Web, applies migrations, repairs a ledger, creates users,
revokes clients or seeds credentials. A deployed image and a present
`CONTROL_WEB_SESSION_KEYS` secret are not proof of an enabled app. With the
rollout flag unset/false, marketing content on the app hostname is expected.

1. **Verify the target and schema.** Use only the personal Supabase project
   `bzdbiswndlqvviiywsvj`, named exactly `phosphor`, with status `ACTIVE_HEALTHY`.
   Never select another product's project or organization/production AWS account
   `559050243724`. Recheck ownership in the authorized owner's dashboard; a name
   alone is not an identity check. Follow the
   [hosted schema checks and version mapping](control-plane.md#hosted-web-schema-verification).
   Keep the checked-in SQL canonical and stop on any mismatch.
2. **Preflight the OAuth redirect allowlist.** An authorized owner supplies a
   Supabase **Management API** token as `SUPABASE_ACCESS_TOKEN`, not the project's
   publishable/service-role key, and not a GitHub token. Use protected environment
   injection or a non-echoing Bash prompt in a private terminal (no recording,
   tracing, `env` dumps or credential-store searches):

   ```bash
   set +x
   IFS= read -r -s -p 'Supabase management token: ' SUPABASE_ACCESS_TOKEN; printf '\n'
   export SUPABASE_ACCESS_TOKEN
   node tools/scripts/web-activation.mjs --project-ref bzdbiswndlqvviiywsvj
   ```

   This performs only GETs. It verifies the fetched project ref, id, exact name
   and health before reading Auth config, then reports whether the exact callback
   pattern is present. No provider configuration or existing redirect values are
   printed. `--help` requires no token and makes no request. There is no custom
   project, API endpoint, callback URL, token argument or credentials-file option.

3. **Append only if approved.** Coordinate with other Auth-config editors first.
   In the same protected environment, explicitly request the narrow write:

   ```bash
   node tools/scripts/web-activation.mjs --project-ref bzdbiswndlqvviiywsvj --apply
   node tools/scripts/web-activation.mjs --project-ref bzdbiswndlqvviiywsvj
   unset SUPABASE_ACCESS_TOKEN
   ```

   Unset the token even if a command fails, and retire a temporary management
   token through the owner's normal process. Never put it in shell arguments,
   repository files, `.env`, CI artifacts or local Supabase config.

   The helper uses the documented [Management API](https://supabase.com/docs/reference/api/introduction)
   `GET /v1/projects/{ref}` and `GET/PATCH /v1/projects/{ref}/config/auth`
   ([public OpenAPI](https://api.supabase.com/api/v1-json)). The token needs project
   read and Auth read access; apply additionally needs Auth write permission.
   PATCH contains **only** `uri_allow_list`, preserving the fetched comma-separated
   string and appending:

   ```text
   https://phosphor-app.saccolabs.com/api/auth/callback\?state=*
   ```

   [Supabase redirect globs](https://supabase.com/docs/guides/auth/redirect-urls#use-wildcards-in-redirect-urls)
   interpret `?` as a wildcard, so `\?` matches the literal query delimiter.
   The single `*` covers the generated base64url state without allowing another
   path segment; there is no hostname/path globstar. This allowlists the
   `redirect_to` URL, not the eventual callback's extra authorization `code`.
   Control still validates the exact 43-character transaction state and refuses
   unexpected/duplicate query parameters. The helper does not decode OAuth state.
   Existing native/loopback redirects, site URL and GitHub provider settings stay
   intact. An exact existing entry makes even `--apply` a no-write success.

   All requests are fixed HTTPS with redirects refused, deadlines and bounded
   responses; errors never include upstream bodies, headers or tokens. Apply
   rechecks the allowlist before PATCH and reads it back afterwards. There is no
   documented conditional PATCH: **serialize concurrent Auth configuration edits**;
   the recheck cannot eliminate the final read/write race. On failure after PATCH,
   the write may have landed. Inspect securely and rerun preflight rather than
   restoring an old whole-config snapshot. Broader existing redirect patterns are
   preserved, not audited or tightened by this helper.

4. **Verify routing and prepare enabled acceptance.** Route both HTTPS origins to
   Control port 5015. Preserve the actual app `Host`, not `X-Forwarded-Host`;
   retain marketing `/` and `/guides/` on the site host. DNS/tunnel connectivity
   alone does not prove Host preservation. Overwrite `x-phosphor-edge` with the
   configured secret on both origins and preserve trusted `cf-connecting-ip`.
   Bypass edge caches for app navigations, manifest, worker, OAuth and private
   APIs: preserve origin `no-store`, never cache cookies/authenticated responses.
   Keep app static CSP without `frame-ancestors` and preserve
   `X-Frame-Options: DENY`; API CSP remains separate. Prepare a browser-capable
   enrolled Host with the exact app Origin admitted and the Pixel on Tailscale.
5. **Use the existing guarded deployment, not the helper, to enable.** Set the
   repository Actions variable `PHOSPHOR_WEB_ENABLED` to literal `true`, supply
   valid `CONTROL_WEB_SESSION_KEYS` through the secret store, and dispatch
   `.github/workflows/deploy-site.yml` on current `main` with `confirm=true`.
   Exact-head successful push CI, `site-production` environment approval,
   `SITE_DEPLOY_HOLD` and Skip-Release checks still apply. Do not bypass a hold;
   `ignore_skip_release` is only an explicit operator override of that footer.
   Enabled deployment selects the Web overlay and rebuilds the site's app link.
   From an authorized operator's GitHub CLI session (these commands mutate the
   repository variable and request deployment):

   ```bash
   gh variable set PHOSPHOR_WEB_ENABLED --repo agustinsacco/Phosphor --body true
   gh workflow run deploy-site.yml --repo agustinsacco/Phosphor --ref main -f confirm=true
   ```

   The workflow's anonymous smoke (also `node tools/scripts/site-web-smoke.mjs`)
   must pass, but proves only app/site routing, static headers and unsigned 401.

6. **Close the real gates before declaring activation accepted.** Initiate GitHub
   OAuth from the app, not the marketing site; verify callback with its state
   query, signed-in session, one bound web client, staying signed in across a
   Control restart, and sign-out. A real
   OAuth flow cannot be tested while the rollout is disabled; treat enabling as
   a guarded acceptance window, not completion. Verify enrolled Host discovery,
   HTTPS/WSS proof, explicit control/send and revocation. On a physical Pixel,
   test installation, local-network permission, Tailscale reachability and
   sleep/reconnect. Record outcomes separately from schema checks and anonymous
   smoke; headless fixture success does not satisfy these gates.

If enabled smoke or any real gate fails, set `PHOSPHOR_WEB_ENABLED=false` (or
unset it) and dispatch the same guarded current-main deployment with
`confirm=true`. This rebuilds the link-free site and reapplies the base, removing
Web env references. It does not delete keys, undo additive SQL/redirect entries,
revoke existing clients or immediately invalidate five-minute Host grants.

```bash
gh variable set PHOSPHOR_WEB_ENABLED --repo agustinsacco/Phosphor --body false
gh workflow run deploy-site.yml --repo agustinsacco/Phosphor --ref main -f confirm=true
```

### Repeatable local fixtures

Use the existing isolated Supabase stack, not hosted data. With Docker and the
repository dependencies installed, run the stack suites **sequentially**:

```bash
npm run db:start
npm run test:control-db
npm run test:auth-stack
npm run test:control-stack
npm run db:stop
```

Always stop the disposable stack after testing (including failures); `db:stop`
uses `--no-backup`. `supabase/config.toml` pins `phosphor-control-test`, API 54351,
DB 54352, disabled persistent seeding and fake GitHub credentials only. The stack
runners obtain local test keys without printing them; never publish raw CLI
status/start output. pgTAP fixtures use synthetic users and clean up/roll back;
`supabase/tests/fixtures/fake-github.cjs` supplies deterministic provider behavior.
The auth runner exercises Desktop PKCE/loopback sign-in, and the control runner
exercises real local Auth/RPC with two synthetic owners and signed Host traffic.
They remove their fake-provider container and leave the stack for `db:stop`.
See [local validation](remote-development.md#local-validation).

There is **no full local PWA-to-real-Supabase OAuth seed command**. These stack
suites do not test the PWA callback allowlist. `npm run test:e2e:web` separately
uses the [browser fixture](../apps/web/e2e/README.md): production routes and a real
disposable Host/fake pi, but synthetic Auth/database ports and test-only socket
mapping. Do not confuse those fixtures with real OAuth, TLS/Tailscale or mobile
acceptance. Never seed a real user, session, management token or production
secret into local config. The activation helper's own offline check is:

```bash
npx vitest run tools/scripts/web-activation.test.ts --maxWorkers=2
```
