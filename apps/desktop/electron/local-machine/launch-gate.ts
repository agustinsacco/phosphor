import { homedir } from 'node:os'
import { app } from 'electron'
import type { LocalMachineStatus, LocalRuntimeMode } from '@phosphor/shared/ipc'
import { serviceSetupEnv } from '@phosphor/session-runtime/host-install/session-env'
import { getLoginShellPath } from '@phosphor/session-runtime/pi/shell-env'
import { log } from '../debug-log'
import { createDaemonInstall, type DaemonInstall } from '../daemon/install'
import { daemonRoots } from '../daemon/roots'
import { restartToFinish } from '../ipc/local-service-actions'
import { resolveBinary } from '../pi/binary-lookup'
import { prefs } from '../prefs/backend'
import { claimAutoRelaunch } from './auto-relaunch'
import { desktopGatePorts } from './migration/desktop-ports'
import { createLaunchGate, type LaunchGate } from './migration/gate'
import type { ActionResult } from './migration/gate-actions'
import { migrationPermit } from './migration/journal'
import type { PostCommitSteps } from './migration/post-commit'
import { writeServiceRecord } from './migration/service-record'
import { installView, logInstallChanges } from './install-status'
import { ownerKeyAccess } from './owner-key-access'

/**
 * This Mac's launch gate in Desktop main (D1 §3.6-3.7): called once after
 * IPC registers and before any service, window or session starts. It decides
 * in-app or daemon mode once per process, migrating or rolling a migration
 * forward first when the journal and the service say so. While in-app, or
 * locked (packaged builds never run in-app), it keeps M1's installer looking
 * for the Phosphor service and records the one it installs. A locked launch
 * then relaunches once, so the pre-window gate moves This Mac onto it.
 */

const BEFORE_GATE: LocalMachineStatus = { mode: 'in-app', migration: 'not-needed' }

let gate: LaunchGate | null = null
let install: DaemonInstall | null = null
let installing: LocalMachineStatus['install']
const listeners = new Set<(status: LocalMachineStatus) => void>()

export interface LaunchGateOptions {
  /** M4's steps 15 and 16 (`createPostCommitSteps`); a missing step stays pending. */
  readonly postCommit?: PostCommitSteps
}

/** Decides This Mac's runtime mode; resolves once it is decided. Never rejects. */
export async function runLaunchGate(options: LaunchGateOptions = {}): Promise<LocalRuntimeMode> {
  gate ??= createLaunchGate(desktopGatePorts(options.postCommit ?? {}))
  gate.onStatus(notify)
  ownerKeyAccess.onChange(notify)
  let mode: LocalRuntimeMode
  try {
    mode = await gate.run()
  } catch (error) {
    log('migration', 'launch gate failed', { error: String(error) })
    mode = gate.fail()
  }
  log('migration', 'mode decided', { mode, migration: gate.status().migration })
  if (mode === 'in-app' || gate.status().blocked) startServiceInstall()
  return mode
}

const locked = () => !!gate?.status().blocked

/** The gate's status; while in-app, with the background service install's progress. */
export function launchGateStatus(): LocalMachineStatus {
  const status = gate?.status() ?? BEFORE_GATE
  const ownerKeyAccessStatus = ownerKeyAccess.status()
  return {
    ...status,
    ...((status.mode === 'in-app' || status.blocked) && installing ? { install: installing } : {}),
    ...(ownerKeyAccessStatus ? { ownerKeyAccess: ownerKeyAccessStatus } : {}),
  }
}

function notify(): void {
  const status = launchGateStatus()
  for (const listener of [...listeners]) listener(status)
}

export function onLaunchGateStatus(listener: (status: LocalMachineStatus) => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

const NOT_READY: ActionResult = { ok: false, message: 'Phosphor is still starting.' }

/**
 * In-app: journals Retry for the next launch. Locked: relaunches when the
 * service answers in standby, since only the pre-window gate moves This Mac;
 * otherwise runs the service setup again. Decided from the service itself,
 * not this process's last installer event, so it works offline.
 */
export async function requestMigrationRetry(): Promise<ActionResult> {
  if (!gate) return NOT_READY
  if (!locked()) return gate.retry()
  if ((await gate.lockedRetry()) === 'relaunch') {
    await gate.retry()
    return restartToFinish()
  }
  if (!install) return { ok: false, message: 'The Phosphor service is not answering yet.' }
  install.retry()
  return { ok: true, message: 'Trying to set up the Phosphor service again.' }
}

export async function retryOwnerKeyAccess(): Promise<ActionResult> {
  if (ownerKeyAccess.status() !== 'unavailable')
    return { ok: false, message: 'There is no protected-storage failure to retry.' }
  const result = await ownerKeyAccess.retry()
  if (!result.ok) return { ok: false, message: result.reason }
  install?.retry()
  return {
    ok: true,
    message:
      gate?.status().mode === 'in-app'
        ? 'Service key unlocked. Restart Phosphor if the move to the service is still waiting.'
        : 'Service key unlocked. Phosphor will reconnect to the local service.',
  }
}

/** Locked: a consent the service accepted relaunches at once, so the gate moves This Mac. */
export async function consentMigration(): Promise<ActionResult> {
  if (!gate) return NOT_READY
  const wasLocked = locked()
  const result = await gate.consent()
  return result.ok && wasLocked ? restartToFinish() : result
}

/** Once the service is set up in standby during a locked setup launch: relaunch, at most once. */
function relaunchToMove(): void {
  const status = gate?.status()
  if (status?.blocked?.reason !== 'setup') return
  const store = {
    get: () => prefs().get('autoRelaunches'),
    set: (claims: string[]) => prefs().set('autoRelaunches', claims),
  }
  if (!claimAutoRelaunch(store, app.getVersion(), 'setup')) {
    log('migration', 'auto relaunch already used', { version: app.getVersion() })
    return
  }
  log('migration', 'auto relaunch to move')
  restartToFinish().catch((error: unknown) =>
    log('migration', 'auto relaunch failed', { error: String(error) }),
  )
}

/** Before quit teardown: aborts a migration before its commit point, or waits a bounded time after it. */
export function quitLaunchGate(): Promise<void> {
  install?.stop()
  return gate?.quit() ?? Promise.resolve()
}

/** M1's installer, while in-app: a service it installs is recorded for the next launch's gate. */
function startServiceInstall(): void {
  const userData = app.getPath('userData')
  const roots = daemonRoots({
    isPackaged: app.isPackaged,
    env: process.env,
    home: homedir(),
    platform: process.platform,
    arch: process.arch,
  })
  const baseEnv = serviceSetupEnv(process.env, process.platform)
  install = createDaemonInstall(roots, {
    ownerKey: ownerKeyAccess.get,
    findPi: () => resolveBinary('pi'),
    shellPath: getLoginShellPath,
    baseEnv,
  })
  const permitted = migrationPermit({ isPackaged: app.isPackaged, env: process.env }).allowed
  install.subscribe(logInstallChanges((event, data) => log('local-machine', event, data)))
  install.subscribe((status) => {
    installing = installView(status)
    notify()
  })
  install.subscribe((status) => {
    if (status.state !== 'installed' || !permitted) return
    writeServiceRecord(userData, status, new Date().toISOString())
    gate?.serviceInstalled()
    relaunchToMove()
  })
  install.start()
  app.on('browser-window-focus', () => install?.focus())
}
