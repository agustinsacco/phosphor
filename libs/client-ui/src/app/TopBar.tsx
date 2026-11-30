import { useRemoteLanesStore, useSessionHostLane } from '@/stores/remoteLanes'
import { hostFeatureRefusal } from '@/stores/hostRefusals'
import { MachineChip } from '@/features/machines/RemoteLaneControls'
import { TooltipButton } from '@/components/Tooltip'
import clsx from 'clsx'
import { useChatStore } from '@/stores/chat'
import { useArtifactsStore } from '@/stores/artifacts'
import { useLayoutStore, sessionPanes } from '@/stores/layout'
import { useSessionsStore } from '@/stores/sessions'
import { runningCount, ownerTerminals, useTerminalStore } from '@/stores/terminal'
import {
  ArtifactsIcon,
  ChangesIcon,
  BranchIcon,
  FileIcon,
  SidebarToggleIcon,
  TerminalIcon,
} from '@/components/icons'
import { SessionMenu } from '@/features/chat/SessionMenu'
import { requestChatFind } from '@/features/chat/useChatFind'
import { HostLaneBranchControl } from '@/features/worktrees/HostLaneBranchControl'
import { BranchControl } from '@/features/worktrees/BranchControl'
import { sessionTitle } from '@/lib/sessionTitle'
import { useNameTransition } from '@/features/sessions/nameTransition'
import { formatShortcut } from '@/lib/shortcuts'
import { useLaneWorkBadge } from '@/features/chat/workBadge'
import { LaneLinks } from '@/features/sessions/LaneLinks'
import { useRemoteLaneTitle } from '@/features/sessions/RemoteLanePresentation'
import { UNTITLED_LANE } from '@/features/sessions/remoteLaneView'
import { NotificationsButton } from '@/features/notifications/NotificationsButton'
import { HostTelemetryButton } from '@/features/telemetry/HostTelemetryButton'

/**
 * The window's one and only title bar.
 *
 * Every column used to grow its own `h-11` header, and only the chat's carried
 * `.titlebar-inset-end` — the padding that keeps content clear of the OS
 * close/minimize buttons that Electron paints over the top-right of the page
 * on Linux. That worked exactly until a right-hand pane opened, at
 * which point the *pane* owned the top-right corner and its expand/close
 * buttons rendered underneath the real window controls.
 *
 * Hoisting the bar above all three columns fixes that structurally rather than
 * by tuning padding per column: one element spans the window, so one inset is
 * both necessary and sufficient, and no future pane can reintroduce the bug.
 * It also gives the machine and branch controls a fixed home instead of
 * moving between the home composer and the chat header.
 */
export function TopBar({
  workspacePath,
  machineFiles,
}: {
  workspacePath: string
  machineFiles?: { hostId: string | null; open: boolean; toggle: () => void }
}): React.JSX.Element {
  const activeSessionId = useSessionsStore((s) => s.activeSessionId)
  const sidebarVisible = useLayoutStore((s) => s.sidebarVisible)

  return (
    <header className="titlebar-drag titlebar-inset-start titlebar-inset-end border-border bg-bg flex h-11 shrink-0 items-center gap-2 border-b">
      <IconButton
        title={`${sidebarVisible ? 'Hide' : 'Show'} sidebar (${formatShortcut('mod', 'B')})`}
        active={false}
        onClick={() => useLayoutStore.getState().toggleSidebar()}
      >
        <SidebarToggleIcon />
      </IconButton>

      {/* Every lane reads the same, Host or in-app: machine, branch, title, PRs,
          then the panes. The project is the sidebar's to say, and Swarm the
          composer's.

          Session screens only. The home screen renders its folder and branch
          controls directly above its composer, where choosing them is the
          point of the screen rather than window furniture. One surface owns
          them per screen. */}
      {activeSessionId ? (
        <>
          <MachineChip sessionId={activeSessionId} />
          <SessionBranchControl sessionId={activeSessionId} workspacePath={workspacePath} />
          <ActiveSessionControls sessionId={activeSessionId} />
        </>
      ) : (
        <>
          <div className="min-w-0 flex-1" />
          {machineFiles?.hostId && (
            <MachineFilesButton
              hostId={machineFiles.hostId}
              open={machineFiles.open}
              toggle={machineFiles.toggle}
            />
          )}
        </>
      )}
      {/* The machine, not the lane: this slot is here on the home screen too. */}
      <HostTelemetryButton />
      <NotificationsButton />
    </header>
  )
}

/** The lane's one branch slot: a Host lane's from its Host, an in-app lane's on this disk. */
function SessionBranchControl({
  sessionId,
  workspacePath,
}: {
  sessionId: string
  workspacePath: string
}): React.JSX.Element | null {
  const entry = useSessionsStore((s) => s.live[sessionId])
  if (entry?.target?.kind !== 'remote') return <BranchControl workspacePath={workspacePath} />
  return entry.laneId ? (
    <HostLaneBranchControl hostId={entry.target.hostId} laneId={entry.laneId} />
  ) : null
}

function MachineFilesButton({
  hostId,
  open,
  toggle,
}: {
  hostId: string
  open: boolean
  toggle: () => void
}): React.JSX.Element {
  const host = useRemoteLanesStore((s) => s.hosts[hostId])
  const reason = hostFeatureRefusal(host, 'workspaces.read')
  return (
    <TooltipButton
      title={reason ?? 'Files pane'}
      aria-label="Files pane"
      disabled={reason !== undefined}
      onClick={toggle}
      className={clsx(
        'titlebar-no-drag flex h-7 w-7 shrink-0 items-center justify-center rounded-md',
        open ? 'bg-accent-soft text-accent' : 'text-text-tertiary',
      )}
    >
      <FileIcon />
    </TooltipButton>
  )
}

/**
 * Session title plus the pane switches. Split out so the bar renders the same
 * height and gutters on the home screen, where there is no session to describe.
 */
function ActiveSessionControls({ sessionId }: { sessionId: string }): React.JSX.Element {
  // A listed Host lane reads as it does everywhere else (useRemoteLaneTitle).
  const hostLane = useSessionHostLane(sessionId)
  const hostTitle = useRemoteLaneTitle(hostLane?.lane, hostLane?.hostId, sessionId)
  // pi never auto-titles, so fall back to the thread's own first prompt — the
  // same chain the sidebar uses (see lib/sessionTitle). Not read for a listed Host lane.
  const localTitle = useChatStore((s) => {
    if (hostLane?.lane) return undefined
    const chat = s.sessions[sessionId]
    const explicitName = chat?.meta?.sessionName
    if (explicitName?.trim()) return sessionTitle({ explicitName })
    const first = chat?.items.find((item) => item.kind === 'user')
    return sessionTitle({
      explicitName,
      firstUserText: first?.kind === 'user' ? first.text : undefined,
    })
  })
  // Desktop names a lane nothing names yet as any new session, Host lane or not.
  const title = (hostTitle === UNTITLED_LANE ? undefined : hostTitle) ?? localTitle
  const naming = useNameTransition(sessionId)
  const rightPane = useLayoutStore((s) => sessionPanes(s, sessionId).pane)

  return (
    <>
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <span
          // See the sidebar row: re-keyed so the generated name animates in
          // rather than replacing the placeholder text in place.
          key={title ?? ''}
          data-tooltip={naming.pending ? 'Naming this chat…' : undefined}
          className={clsx(
            'text-text truncate text-lg font-semibold',
            naming.pending && 'name-pending',
            naming.settled && 'name-enter',
          )}
        >
          {title ?? 'New session'}
        </span>
        <LaneLinks sessionId={sessionId} />
        {/* The lane's options ride with the lane they describe. The far right of
            the bar is the machine's, which is there on the home screen as well. */}
        <SessionMenu
          sessionId={sessionId}
          onFind={() => {
            const layout = useLayoutStore.getState()
            if (rightPane && sessionPanes(layout, sessionId).expanded)
              layout.toggleRightExpanded(sessionId)
            requestChatFind(sessionId)
          }}
        />
      </div>
      {/* Reference order: terminal, files, changes, artifacts, subagents. */}
      <TerminalButton sessionId={sessionId} active={rightPane === 'terminal'} />
      <IconButton
        title={`Files pane (${formatShortcut('mod', 'shift', 'E')})`}
        active={rightPane === 'files'}
        onClick={() => useLayoutStore.getState().toggleRightPane('files', sessionId)}
      >
        <FileIcon />
      </IconButton>
      <IconButton
        title={`Changes pane (${formatShortcut('mod', 'shift', 'G')})`}
        active={rightPane === 'changes'}
        onClick={() => useLayoutStore.getState().toggleRightPane('changes', sessionId)}
      >
        <ChangesIcon />
      </IconButton>
      <ArtifactsButton sessionId={sessionId} active={rightPane === 'artifacts'} />
      <SubagentsButton sessionId={sessionId} active={rightPane === 'subagents'} />
    </>
  )
}

function SubagentsButton({
  sessionId,
  active,
}: {
  sessionId: string
  active: boolean
}): React.JSX.Element {
  const { count, mark, markTitle } = useLaneWorkBadge(sessionId)
  return (
    <div className="relative">
      <IconButton
        title="Subagents pane"
        active={active}
        onClick={() => useLayoutStore.getState().toggleRightPane('subagents', sessionId)}
      >
        <BranchIcon size={16} />
      </IconButton>
      <CountBadge count={count} tone="accent" title={`${count} subagents active`} />
      {mark && (
        <span
          className="text-warning absolute -left-0.5 -top-1 text-xs"
          data-tooltip={markTitle ?? undefined}
        >
          {mark}
        </span>
      )}
    </div>
  )
}

/** Numeric badge anchored to a bar button's bottom-right corner. */
function CountBadge({
  count,
  tone = 'neutral',
  title,
}: {
  count: number
  tone?: 'neutral' | 'success' | 'accent'
  title?: string
}): React.JSX.Element | null {
  if (count === 0) return null
  return (
    <span
      data-tooltip={title}
      className={clsx(
        'pointer-events-none absolute -bottom-0.5 -right-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full px-0.5 text-2xs font-bold',
        tone === 'success'
          ? 'bg-success/15 text-success'
          : tone === 'accent'
            ? 'bg-accent-soft text-accent'
            : 'bg-bg-secondary text-text-secondary',
      )}
    >
      {count > 9 ? '9+' : count}
    </span>
  )
}

function TerminalButton({
  sessionId,
  active,
}: {
  sessionId: string
  active: boolean
}): React.JSX.Element {
  const tabCount = useTerminalStore((s) => ownerTerminals(s, sessionId).tabs.length)
  const running = useTerminalStore((s) => runningCount(s, sessionId))

  return (
    <div className="relative">
      <IconButton
        title={`Terminal pane (${formatShortcut('mod', '`')})`}
        active={active}
        onClick={() => useLayoutStore.getState().toggleRightPane('terminal', sessionId)}
      >
        <TerminalIcon />
      </IconButton>
      <CountBadge
        count={tabCount}
        tone={running > 0 ? 'success' : 'neutral'}
        title={
          running > 0 ? `${running} running` : `${tabCount} terminal${tabCount > 1 ? 's' : ''}`
        }
      />
      {running > 0 && (
        <span
          className="bg-success absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full"
          data-tooltip={`${running} process${running > 1 ? 'es' : ''} running`}
        />
      )}
    </div>
  )
}

function ArtifactsButton({
  sessionId,
  active,
}: {
  sessionId: string
  active: boolean
}): React.JSX.Element | null {
  const count = useArtifactsStore((s) => Object.keys(s.bySession[sessionId] ?? {}).length)
  const unseen = useArtifactsStore((s) => s.unseen[sessionId] ?? 0)
  const target = useSessionsStore((s) => s.live[sessionId]?.target)
  const readable = useRemoteLanesStore((s) => {
    const host = target?.kind === 'remote' ? s.hosts[target.hostId] : undefined
    return host?.state === 'ready' && host.capabilities.includes('artifacts.read')
  })
  if (target?.kind === 'remote' ? !readable : count === 0) return null

  return (
    <div className="relative">
      <IconButton
        title="Artifacts pane"
        active={active}
        onClick={() => useLayoutStore.getState().toggleRightPane('artifacts', sessionId)}
      >
        <ArtifactsIcon />
      </IconButton>
      {count > 0 && <CountBadge count={count} tone="accent" title={`${count} artifacts`} />}
      {unseen > 0 && !active && (
        <span className="bg-accent absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full" />
      )}
    </div>
  )
}

function IconButton({
  title,
  active,
  onClick,
  children,
}: {
  title: string
  active: boolean
  onClick: () => void
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <TooltipButton
      title={title}
      onClick={onClick}
      className={clsx(
        'flex h-7 w-7 shrink-0 items-center justify-center rounded-md transition-colors',
        active
          ? 'bg-accent-soft text-accent'
          : 'text-text-tertiary hover:text-text hover:bg-bg-secondary',
      )}
    >
      {children}
    </TooltipButton>
  )
}
