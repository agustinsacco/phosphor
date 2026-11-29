import { basename, isAbsolute, join } from 'node:path'
import { isWorktreeFolder } from '@phosphor/shared/worktree-segment'
import type { SessionMeta, WorkspaceInfo, WorktreeInfo } from '@phosphor/shared/models'
import { presentSessionFiles, visibleLane, visibleWorktrees } from '@phosphor/shared/visible-lanes'
import type { ArchiveRecord } from '@phosphor/session-runtime/lane-archive/storage'
import type {
  IncompleteSource,
  PlanArchiveFact,
  PlanFacts,
  PlanFolderFact,
  PlanPrefs,
  PlanSessionFact,
} from './plan-facts'
import { scanRoutines } from './scan-routines'
import { isDesktopBrainLane } from '../../brain/lane-folder'

/**
 * Step 3's input: what Desktop's sidebar shows today, computed in main the
 * way the renderer computes it (`useKnownWorkspaces`, `useWorktreeDiscovery`,
 * `useLocalSidebarGroups`). The recents (never Desktop's private Brain lane,
 * which stays in-app), realpathed and de-duplicated, then
 * each sandbox; per folder its sessions, its live git worktrees and the
 * retained checkouts of removed ones; rewound predecessors and lanes a
 * routine owns are scanned but not visible. Every disk read is a port.
 * Every enumeration either completes or is recorded in `incomplete`, which
 * refuses the plan: a source that fails silently never shrinks the move.
 */

/** Desktop's archive list as `LaneArchiveStorage.list()` answers it: at most 1,000 entries. */
export interface ArchiveListing {
  readonly entries: readonly ArchiveRecord[]
  readonly truncated: boolean
}

export interface ScanPorts {
  readonly migrationId: string
  readonly machineId: string
  readonly userData: string
  readonly backupDir: string
  readonly prefs: PlanPrefs & { readonly recentWorkspaces: readonly WorkspaceInfo[] }
  /** `<userData>/sandboxes`, realpathed. */
  readonly sandboxBase: string
  readonly sandboxes: () => readonly { path: string; name: string }[]
  readonly realpath: (path: string) => string | null
  readonly listSessions: (folder: string) => Promise<readonly SessionMeta[]>
  readonly listWorktrees: (repo: string) => Promise<readonly WorktreeInfo[]>
  readonly retainedWorkspaces: (repo: string) => Promise<readonly string[]>
  readonly archives: () => Promise<ArchiveListing>
  /** Every `.jsonl` file in a folder's session directory; [] when it has none; rejects when unreadable. */
  readonly sessionFiles: (folder: string) => Promise<readonly string[]>
  /** Whether a transcript has a session header (a lane); rejects when it cannot be read. */
  readonly isSession: (path: string) => Promise<boolean>
  readonly exists: (path: string) => boolean
  /** Bytes, or 0 when it cannot be read. */
  readonly size: (path: string) => number
  /** The backup's consistent routines copy, or null when This Mac has none. */
  readonly routinesCopy: string | null
  /** The move's budget; once aborted the scan starts no further step and rejects. */
  readonly signal?: AbortSignal
}

interface FolderScan {
  readonly folders: PlanFolderFact[]
  readonly folderRealpaths: Record<string, string>
  readonly duplicateFolders: string[]
}

/**
 * The recents (worktree folders never are), then each sandbox not already
 * listed, then each folder a routine uses that neither listed (`routineFolders`,
 * realpathed): a routine saved against any folder moves with its folder.
 */
export function scanFolders(ports: ScanPorts, routineFolders: readonly string[] = []): FolderScan {
  const folders: PlanFolderFact[] = []
  const folderRealpaths: Record<string, string> = {}
  const duplicateFolders: string[] = []
  const seen = new Set<string>()
  const add = (path: string, name: string, sandbox: boolean) => {
    const real = ports.realpath(path) ?? path
    folderRealpaths[path] = real
    if (seen.has(real)) {
      duplicateFolders.push(path)
      return
    }
    seen.add(real)
    folders.push({ path: real, name, sandbox })
  }
  const insideSandboxes = (path: string) => path.startsWith(`${ports.sandboxBase}/`)
  for (const recent of ports.prefs.recentWorkspaces)
    if (
      !isWorktreeFolder(recent.path) &&
      !isDesktopBrainLane(recent.path, ports.userData, ports.realpath)
    ) {
      const real = ports.realpath(recent.path) ?? recent.path
      add(recent.path, recent.name, insideSandboxes(real))
    }
  for (const sandbox of ports.sandboxes()) {
    const real = ports.realpath(sandbox.path) ?? sandbox.path
    if (!seen.has(real)) add(sandbox.path, sandbox.name, true)
  }
  for (const path of routineFolders)
    if (isAbsolute(path) && !seen.has(path) && !isWorktreeFolder(path))
      add(path, basename(path), insideSandboxes(path))
  return { folders, folderRealpaths, duplicateFolders: [...new Set(duplicateFolders)] }
}

interface ScannedDir {
  readonly dir: string
  readonly root: string
  readonly branch: string | null
}

/**
 * Each folder, then (repositories only) its visible worktrees, as the sidebar
 * discovers them. A folder that is not a repository has no worktrees; one that
 * is, but whose worktrees or retained checkouts cannot be listed, is counted.
 */
async function sessionDirs(ports: ScanPorts, folders: readonly PlanFolderFact[]) {
  const unlisted: string[] = []
  const dirs: ScannedDir[] = []
  const seen = new Set<string>()
  const push = (dir: ScannedDir) => {
    if (seen.has(dir.dir)) return
    seen.add(dir.dir)
    dirs.push(dir)
  }
  for (const folder of folders) {
    ports.signal?.throwIfAborted()
    push({ dir: folder.path, root: folder.path, branch: null })
    if (folder.sandbox) continue
    const checkouts = await ports.listWorktrees(folder.path).catch(() => null)
    ports.signal?.throwIfAborted()
    const retained = await ports.retainedWorkspaces(folder.path).catch(() => null)
    ports.signal?.throwIfAborted()
    if (retained === null || (checkouts === null && ports.exists(join(folder.path, '.git'))))
      unlisted.push(folder.path)
    const listed: readonly WorktreeInfo[] = checkouts ?? []
    const branches = new Map(listed.map((w) => [w.realPath || w.path, w.branch]))
    for (const path of visibleWorktrees(retained ?? [], listed)) {
      ports.signal?.throwIfAborted()
      push({ dir: path, root: folder.path, branch: branches.get(path) ?? null })
    }
  }
  return { dirs, unlisted }
}

/**
 * Transcripts in `dir` that Desktop's scanner did not list and that are, or
 * may be, lanes: an unreadable directory, each file that cannot be read; a
 * file with no session header (never a lane) is not one.
 */
async function unreadTranscripts(
  ports: ScanPorts,
  dir: string,
  listed: readonly SessionMeta[],
): Promise<string[]> {
  ports.signal?.throwIfAborted()
  let files: readonly string[]
  try {
    files = await ports.sessionFiles(dir)
  } catch {
    ports.signal?.throwIfAborted()
    return [dir]
  }
  const known = new Set(listed.map((meta) => meta.path))
  const unread: string[] = []
  for (const file of files) {
    ports.signal?.throwIfAborted()
    if (!known.has(file) && (await ports.isSession(file).catch(() => true))) unread.push(file)
  }
  ports.signal?.throwIfAborted()
  return unread
}

function sessionFact(
  ports: ScanPorts,
  meta: SessionMeta,
  dir: ScannedDir,
  visible: boolean,
  routine: boolean,
): PlanSessionFact {
  return {
    path: meta.path,
    sessionId: meta.sessionId,
    cwd: meta.cwd || dir.dir,
    rootPath: dir.root,
    worktree: dir.dir !== dir.root,
    createdAt: meta.createdAt,
    mtimeMs: meta.mtimeMs,
    lastActivityAt: meta.lastActivityAt,
    ...(meta.name ? { name: meta.name } : {}),
    ...(meta.firstUserText ? { firstUserText: meta.firstUserText } : {}),
    branch: dir.branch,
    size: ports.size(meta.path),
    cwdMissing: !ports.exists(meta.cwd || dir.dir),
    visible,
    routine,
  }
}

/** Every session in the scanned folders, with the sidebar's visibility rule applied. */
export async function scanSessions(
  ports: ScanPorts,
  folders: readonly PlanFolderFact[],
  routineLanes: ReadonlySet<string>,
): Promise<{ sessions: PlanSessionFact[]; unread: string[]; unlisted: string[] }> {
  const listed: { meta: SessionMeta; dir: ScannedDir }[] = []
  const byDir: Record<string, SessionMeta[]> = {}
  const { dirs, unlisted } = await sessionDirs(ports, folders)
  const unread: string[] = []
  for (const dir of dirs) {
    ports.signal?.throwIfAborted()
    const metas = [...(await ports.listSessions(dir.dir))]
    ports.signal?.throwIfAborted()
    byDir[dir.dir] = metas
    unread.push(...(await unreadTranscripts(ports, dir.dir, metas)))
    for (const meta of metas) listed.push({ meta, dir })
  }
  const present = presentSessionFiles(byDir, [])
  const pinned = new Set(ports.prefs.pinnedSessions)
  const seen = new Set<string>()
  const sessions: PlanSessionFact[] = []
  for (const { meta, dir } of listed) {
    if (seen.has(meta.path)) continue
    seen.add(meta.path)
    const routine = routineLanes.has(meta.path)
    const visible =
      !routine &&
      visibleLane(meta.path, ports.prefs.rewoundSessions, present, {
        pinned: pinned.has(meta.path),
      })
    sessions.push(sessionFact(ports, meta, dir, visible, routine))
  }
  sessions.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  return { sessions, unread, unlisted }
}

/** The migrated folder an archived lane belongs to: the deepest one holding its folder. */
export function archiveFolder(
  record: ArchiveRecord,
  folders: readonly PlanFolderFact[],
  realpath: (path: string) => string | null,
): string | null {
  const candidates = [record.repository, record.cwd].flatMap((p) =>
    p ? [p, realpath(p) ?? p] : [],
  )
  let best: string | null = null
  for (const folder of folders)
    for (const path of candidates)
      if (
        (path === folder.path || path.startsWith(`${folder.path}/`)) &&
        folder.path.length > (best?.length ?? -1)
      )
        best = folder.path
  return best
}

/** The facts `buildPlan` maps. */
export async function scanPlanFacts(ports: ScanPorts): Promise<PlanFacts> {
  const routines = scanRoutines({
    backupDir: ports.backupDir,
    consistent: ports.routinesCopy,
    realpath: ports.realpath,
  })
  const { folders, folderRealpaths, duplicateFolders } = scanFolders(
    ports,
    routines?.fact.workspaces ?? [],
  )
  ports.signal?.throwIfAborted()
  const scanned = await scanSessions(ports, folders, routines?.laneIndex ?? new Set())
  ports.signal?.throwIfAborted()
  const listing = await ports.archives()
  ports.signal?.throwIfAborted()
  const archives: PlanArchiveFact[] = [...listing.entries]
    .sort((a, b) => (a.id < b.id ? -1 : 1))
    .map((record) => ({ record, folder: archiveFolder(record, folders, ports.realpath) }))
  const incomplete: Partial<Record<IncompleteSource, number>> = {
    ...(scanned.unread.length ? { sessions: scanned.unread.length } : {}),
    ...(scanned.unlisted.length ? { worktrees: scanned.unlisted.length } : {}),
    ...(listing.truncated ? { archives: listing.entries.length } : {}),
  }
  const bindings = ports.prefs.claudeAccounts?.bindings ?? {}
  return {
    migrationId: ports.migrationId,
    machineId: ports.machineId,
    userData: ports.userData,
    prefs: ports.prefs,
    folders,
    folderRealpaths,
    duplicateFolders,
    sessions: scanned.sessions,
    archives,
    sandboxRoot: folders.some((f) => f.sandbox) ? ports.sandboxBase : null,
    routines: routines?.fact ?? null,
    accountBindings: Object.fromEntries(
      Object.entries(bindings).filter(([sessionFile]) => ports.exists(sessionFile)),
    ),
    incomplete,
    ...(scanned.unread.length + scanned.unlisted.length
      ? { unread: [...scanned.unlisted, ...scanned.unread] }
      : {}),
  }
}
