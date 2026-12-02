import { randomUUID } from 'node:crypto'
import { existsSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { app } from 'electron'
import { errnoIs } from '@phosphor/session-runtime/fs-safety'
import { createLaneArchiveStorage } from '@phosphor/session-runtime/lane-archive/storage'
import {
  isOwnerLockHolderLive,
  readOwnerLock,
} from '@phosphor/session-runtime/owner-lock/owner-lock'
import { listSandboxFolders } from '@phosphor/session-runtime/sandboxes/folders'
import { log } from '../../debug-log'
import { daemonRoots } from '../../daemon/roots'
import { listWorktrees } from '../../fs/git-worktrees'
import { retainedWorkspacesStrict } from '../../maintenance/conversations'
import {
  listSessions,
  parseSessionFile,
  piAgentDir,
  piSessionsRoot,
  readSavedTranscript,
  sessionDirForCwd,
} from '../../pi/session-scanner'
import { prefs } from '../../prefs/backend'
import { routinesFileName } from '../../routines'
import { sandboxBase } from '../../sandbox-service'
import { getClaudeAccountPrefs, getPrefs } from '../../store'
import { e2eDaemonHook } from '../e2e-daemon'
import { decideLocalRuntimeMode, type LocalDaemonAccess } from '../mode'
import { ownerKeyAccess } from '../owner-key-access'
import { localDaemonLocation } from '../transport'
import type { CrashSide } from './commit'
import type { GatePorts } from './gate'
import { MIGRATION_DIR, migrationPermit, type MigrationStep } from './journal'
import { inputFingerprint } from './fingerprint'
import { scanInventory } from './inventory'
import { hasLegacyData } from './legacy-data'
import { openOwnerChannel, type OwnerChannel } from './owner-channel'
import type { PostCommitSteps } from './post-commit'
import { scanPlanFacts } from './scan'
import { recordedFeatures, writeServiceRecord } from './service-record'
import { fileVerifyPorts } from './verify'
import { LOCAL_MACHINE_LABEL } from '../label'

/**
 * The launch gate's ports in Desktop main: real userData, pi's folders,
 * Desktop's own scanners and the service's install roots. Every location
 * comes from Electron or M1's roots, which a packaged app alone reads; an
 * unpackaged build reaches a service only through E1's gated e2e hook.
 */

/** Unpackaged and permitted only: `<step>:<before|after>` ends the process there (E2E crash cases). */
export const MIGRATION_CRASH_ENV = 'PHOSPHOR_MIGRATION_CRASH_AT'

/** Unpackaged only, with `PHOSPHOR_TEST_USER_DATA`: `1` runs the packaged builds' locked policy (E2E). */
export const E2E_LOCKED_POLICY_ENV = 'PHOSPHOR_E2E_LOCKED_POLICY'

/** Packaged builds never run in-app lanes; an unpackaged e2e run opts in through the gated hook. */
function lockedPolicy(): boolean {
  if (app.isPackaged) return true
  return process.env[E2E_LOCKED_POLICY_ENV] === '1' && !!process.env.PHOSPHOR_TEST_USER_DATA
}

/** Transcripts in the recents' and sandboxes' session directories: what a locked Mac has waiting. */
function waitingLanes(): number {
  const folders = new Set([
    ...getPrefs().recentWorkspaces.map((w) => w.path),
    ...listSandboxFolders(sandboxBase()).map((s) => s.path),
  ])
  let count = 0
  for (const folder of folders)
    try {
      count += readdirSync(sessionDirForCwd(folder)).filter((f) => f.endsWith('.jsonl')).length
    } catch {
      // No session directory: nothing waits there.
    }
  return count
}

const realpath = (path: string): string | null => {
  try {
    return realpathSync.native(path)
  } catch {
    return null
  }
}

/** Desktop's installed service location, independent of owner-key access. */
function serviceLocation() {
  if (!app.isPackaged) return null
  const roots = daemonRoots({
    isPackaged: true,
    env: process.env,
    home: homedir(),
    platform: process.platform,
    arch: process.arch,
  })
  const local = localDaemonLocation({
    isPackaged: true,
    env: process.env,
    home: homedir(),
    roots,
  })
  return local.on ? local.location : null
}

/** Canonical installed location, also available when the service is not running. */
export function installedBrainStateDirectory(): string | undefined {
  const location = serviceLocation()
  return location?.kind === 'service' ? location.stateDir : undefined
}

function serviceAccess(): LocalDaemonAccess | null {
  const location = serviceLocation()
  if (!location) return null
  return {
    location,
    ownerKey: async () => {
      const result = await ownerKeyAccess.get()
      if (!result.ok) throw new Error(result.reason)
      return result.key
    },
  }
}

/** Where daemon mode points when no service can be reached: a scratch-free path that never answers. */
function unreachableAccess(userData: string): LocalDaemonAccess {
  const dir = join(userData, MIGRATION_DIR, 'no-service')
  return {
    location: { kind: 'dev', socket: join(dir, 'none.sock'), configDir: dir },
    ownerKey: () =>
      Promise.reject(new Error(`${LOCAL_MACHINE_LABEL}’s Phosphor service is not reachable.`)),
  }
}

function crashHook(
  permitted: boolean,
): ((step: MigrationStep, side: CrashSide) => void) | undefined {
  const value = process.env[MIGRATION_CRASH_ENV]
  if (app.isPackaged || !permitted || !value) return undefined
  return (step, side) => {
    if (value !== `${step}:${side}`) return
    log('migration', 'e2e crash', { step, side })
    process.kill(process.pid, 'SIGKILL')
  }
}

/** Every transcript file in `folder`'s session directory, whether or not the scanner lists it. */
async function sessionFiles(folder: string): Promise<string[]> {
  const dir = sessionDirForCwd(folder)
  try {
    return (await readdir(dir)).filter((f) => f.endsWith('.jsonl')).map((f) => join(dir, f))
  } catch (error) {
    if (errnoIs(error, 'ENOENT')) return []
    throw error
  }
}

/** Claude accounts are their own pref, which getPrefs() never returns: the plan needs both. */
function migrationPrefs() {
  return { ...getPrefs(), claudeAccounts: getClaudeAccountPrefs() }
}

/** Names in `dir` that pass `keep`; none when it cannot be read. */
const entries = (dir: string, keep: (name: string) => boolean = () => true): boolean => {
  try {
    return readdirSync(dir).some(keep)
  } catch {
    return false
  }
}

function legacyKeys(userData: string): boolean {
  return hasLegacyData({
    prefs: getPrefs(),
    claudeAccounts: getClaudeAccountPrefs().accounts.length,
    archives: () => entries(join(userData, 'lane-archive'), (name) => name.endsWith('.json')),
    routines: () => existsSync(join(userData, routinesFileName())),
    sandboxes: () => listSandboxFolders(sandboxBase()).length,
    artifacts: () => entries(join(userData, 'artifacts')),
  })
}

async function readLock(): Promise<'free' | 'daemon'> {
  const holder = await readOwnerLock(piAgentDir())
  return holder?.owner === 'daemon' && (await isOwnerLockHolderLive(holder)) ? 'daemon' : 'free'
}

async function lockHolder() {
  const holder = await readOwnerLock(piAgentDir())
  return holder ? { pid: holder.pid, program: holder.program } : null
}

/** The gate's owner channel to This Mac's service, for the break-glass restore. */
export function openServiceChannel(): Promise<OwnerChannel | null> {
  const hook = e2eDaemonHook()
  const access = hook.on ? hook.access : serviceAccess()
  return access ? openOwnerChannel({ ...access, uid: process.getuid?.() }) : Promise.resolve(null)
}

/** The move's folders and lanes from the scan alone (`inventory.ts`). */
function moveInventory(userData: string, scan: GatePorts['runner']['scan'], signal: AbortSignal) {
  return scanInventory({
    scan,
    migrationDir: join(userData, MIGRATION_DIR),
    routinesFile: join(userData, routinesFileName()),
    signal,
  })
}

/** The inputs a move plans from, as `fingerprint.ts` hashes them. */
function moveFingerprint(userData: string): string {
  return inputFingerprint({
    userData,
    routinesFile: routinesFileName(),
    sessionsRoot: piSessionsRoot(),
    folders: [
      ...getPrefs().recentWorkspaces.map((w) => w.path),
      ...listSandboxFolders(sandboxBase()).map((s) => s.path),
    ],
    sessionDir: sessionDirForCwd,
    desktopVersion: app.getVersion(),
  })
}

export function desktopGatePorts(postCommit: PostCommitSteps): GatePorts {
  const userData = app.getPath('userData')
  const permit = migrationPermit({ isPackaged: app.isPackaged, env: process.env })
  const hook = e2eDaemonHook()
  const lanes = createLaneArchiveStorage(join(userData, 'lane-archive'), piSessionsRoot())
  // The runner's input: ids, the attempt's backupDir, its routines copy and the budget signal.
  const scan: GatePorts['runner']['scan'] = (input) =>
    scanPlanFacts({
      ...input,
      userData,
      prefs: migrationPrefs(),
      sandboxBase: sandboxBase(),
      sandboxes: () => listSandboxFolders(sandboxBase()),
      realpath,
      listSessions,
      listWorktrees,
      retainedWorkspaces: retainedWorkspacesStrict,
      archives: () => lanes.list(),
      sessionFiles,
      isSession: async (path) => (await parseSessionFile(path, 0)) !== null,
      exists: existsSync,
      size: (path) => statSync(path, { throwIfNoEntry: false })?.size ?? 0,
    })
  return {
    migrationDir: join(userData, MIGRATION_DIR),
    permit,
    packaged: app.isPackaged,
    locked: lockedPolicy(),
    waitingLanes,
    fingerprint: () => moveFingerprint(userData),
    inventory: (signal) => moveInventory(userData, scan, signal),
    recordService: (installed) => writeServiceRecord(userData, installed, new Date().toISOString()),
    readLock,
    lockHolder,
    legacyKeys: () => legacyKeys(userData),
    localRuntime: () => !!prefs().get('localRuntime'),
    recordedFeatures: () =>
      recordedFeatures({
        userData,
        isPackaged: app.isPackaged,
        migrationPermitted: permit.allowed,
        env: process.env,
      }),
    access: hook.on ? hook.access : serviceAccess(),
    unreachable: unreachableAccess(userData),
    e2eDaemon: hook.on,
    openChannel: (access) => openOwnerChannel({ ...access, uid: process.getuid?.() }),
    decide: (mode, access, options) =>
      mode === 'daemon'
        ? decideLocalRuntimeMode('daemon', access)
        : decideLocalRuntimeMode('in-app', options),
    runner: {
      userData,
      migrationDir: join(userData, MIGRATION_DIR),
      now: Date.now,
      newId: randomUUID,
      desktopVersion: app.getVersion(),
      routinesFile: routinesFileName(),
      scan,
      archives: () => lanes.list(),
      verify: {
        ...fileVerifyPorts,
        readTranscript: readSavedTranscript,
        exists: existsSync,
        accounts: () => getClaudeAccountPrefs().accounts.length,
      },
      desktop: { agentDir: piAgentDir(), sessionsRoot: piSessionsRoot() },
      postCommit,
      writeLocalRuntime: (value) => prefs().set('localRuntime', value),
      log: (event, data) => log('migration', event, data),
      crash: crashHook(permit.allowed),
    },
  }
}
