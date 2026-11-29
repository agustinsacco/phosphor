import type { LocalMachineStatus, LocalRuntimeMode } from '@phosphor/shared/ipc'
import type { LocalDaemonAccess } from '../mode'
import { rollForward, type CommitOutcome } from './commit'
import { decideLaunch, type LaunchFacts, type LaunchPlan, type LockFact } from './decision'
import { consentMigration, retryMigration, type ActionResult } from './gate-actions'
import {
  POST_COMMIT_STEPS,
  journalWriter,
  readJournal,
  stepDone,
  withState,
  type JournalRead,
  type JournalWriter,
  type MigrationJournal,
  type MigrationPermit,
} from './journal'
import type { OwnerChannel } from './owner-channel'
import { MIGRATION_BUDGET_MS, runMigration, type RunnerPorts, type RunOutcome } from './runner'
import { holdThisMac, locksThisMac, type LockPorts } from './gate-lock'
import { rememberedRefusal, writeRefusalMemo } from './refusal-memo'
import { hasLocalServiceFeatures } from './service-record'

/**
 * The launch gate's core: reads the facts, decides with `decideLaunch`, asks
 * the service when the row needs it (over its own short-lived owner channel,
 * opened time-bounded and closed before the mode is decided), runs or rolls
 * the migration forward, then decides the runtime mode once. Electron-free;
 * `launch-gate.ts` binds it.
 */

export type GateRunnerPorts = Omit<RunnerPorts, 'owner' | 'writer' | 'quit' | 'onStep'>

export interface GatePorts {
  readonly migrationDir: string
  readonly permit: MigrationPermit
  readonly packaged: boolean
  /**
   * The locked policy (packaged builds, or the gated e2e hook): no outcome
   * starts the in-app runtime except a break-glass revert; This Mac is locked
   * in daemon mode over `unreachable` until a launch moves it.
   */
  readonly locked: boolean
  readonly waitingLanes?: LockPorts['waitingLanes']
  readonly inventory?: LockPorts['inventory']
  /** A cheap fingerprint of the move's inputs; an unchanged refusal is not planned again. */
  readonly fingerprint?: () => string
  readonly readLock: () => Promise<LockFact>
  readonly legacyKeys: () => boolean
  readonly localRuntime: () => boolean
  readonly recordedFeatures: () => readonly string[] | null
  /** Writes Desktop's install record for an authenticated standby service (`service-record.ts`). */
  readonly recordService?: (installed: { version: string; machineId: string }) => void
  /** How to reach This Mac's service, or null when this process cannot. */
  readonly access: LocalDaemonAccess | null
  /** Stands in for `access` when daemon mode must show a service it cannot reach. */
  readonly unreachable: LocalDaemonAccess
  readonly e2eDaemon: boolean
  readonly openChannel: (access: LocalDaemonAccess) => Promise<OwnerChannel | null>
  readonly runner: GateRunnerPorts
  readonly decide: (mode: LocalRuntimeMode, access: LocalDaemonAccess) => void
}

/** Bounds a quit's wait for a commit already requested; the next launch rolls it forward. */
export const QUIT_AFTER_COMMIT_MS = 15_000

export const journalOf = (read: JournalRead): MigrationJournal | null =>
  read.kind === 'ok' ? read.journal : null

interface Gate {
  readonly ports: GatePorts
  status: LocalMachineStatus
  readonly listeners: Set<(status: LocalMachineStatus) => void>
  readonly quitting: AbortController
  running: Promise<LocalRuntimeMode> | null
}

function publish(gate: Gate, next: LocalMachineStatus) {
  gate.status = next
  for (const listener of [...gate.listeners]) listener(next)
}

const writer = (gate: Gate): JournalWriter =>
  journalWriter(gate.ports.migrationDir, gate.ports.permit)
const isoNow = (gate: Gate) => new Date(gate.ports.runner.now()).toISOString()

async function facts(ports: GatePorts, read: JournalRead): Promise<LaunchFacts> {
  const journal = journalOf(read)
  return {
    permitted: ports.permit.allowed,
    journal: read,
    lock: await ports.readLock(),
    // A consented journal is the user's choice to move a service Desktop did not install.
    recorded:
      hasLocalServiceFeatures(ports.recordedFeatures() ?? undefined) ||
      journal?.state === 'consented',
    legacyKeys: ports.legacyKeys(),
    localRuntime: ports.localRuntime(),
    reachable: ports.access !== null,
    packaged: ports.packaged,
    e2eDaemon: ports.e2eDaemon,
  }
}

async function decide(
  gate: Gate,
  mode: LocalRuntimeMode,
  next: LocalMachineStatus,
): Promise<LocalRuntimeMode> {
  if (mode === 'in-app' && gate.ports.locked && locksThisMac(next)) {
    const budgetMs = gate.ports.runner.budgetMs ?? MIGRATION_BUDGET_MS
    const held = await holdThisMac({ ...gate.ports, budgetMs }, next)
    publish(gate, held.status)
    gate.ports.decide(held.mode, gate.ports.unreachable)
    return held.mode
  }
  publish(gate, { ...next, mode })
  gate.ports.decide(mode, gate.ports.access ?? gate.ports.unreachable)
  return mode
}

const serviceDown = (gate: Gate, migration: LocalMachineStatus['migration']) =>
  decide(gate, 'daemon', { mode: 'daemon', migration, service: 'down' })

/**
 * Committed: the service owns the lanes. A post-commit step (device re-key,
 * quarantine) that did not finish is repair the next launch replays, shown
 * as such rather than as a finished move.
 */
function afterCommit(gate: Gate, outcome: CommitOutcome): Promise<LocalRuntimeMode> {
  const { failure } = outcome.journal
  if (outcome.kind === 'committed') {
    const pending = POST_COMMIT_STEPS.find((step) => !stepDone(outcome.journal, step))
    return decide(
      gate,
      'daemon',
      pending
        ? {
            mode: 'daemon',
            migration: 'repairing',
            step: pending,
            failure: { step: pending, code: 'post-commit-pending' },
          }
        : { mode: 'daemon', migration: 'committed' },
    )
  }
  return decide(gate, 'daemon', {
    mode: 'daemon',
    migration: 'failed',
    ...(failure ? { failure } : {}),
  })
}

const runnerPorts = (gate: Gate, owner: OwnerChannel): RunnerPorts => ({
  ...gate.ports.runner,
  owner,
  writer: writer(gate),
  quit: gate.quitting.signal,
  onStep: (step) => publish(gate, { ...gate.status, migration: 'running', step }),
})

/** Past the commit point: roll forward, then daemon mode; never in-app. */
async function resume(gate: Gate, journal: MigrationJournal): Promise<LocalRuntimeMode> {
  const { access, permit, packaged } = gate.ports
  // A build that may not write a journal only shows the service's data; it never replays.
  if (!permit.allowed || !access)
    return decide(gate, 'daemon', {
      mode: 'daemon',
      migration: journal.state === 'committed' ? 'committed' : 'running',
      ...(access ? {} : { service: 'down', ...(packaged ? {} : { notice: 'dev-build' }) }),
    })
  if (journal.state === 'committed')
    return afterCommit(gate, await rollForward(runnerPorts(gate, NO_CHANNEL), null, journal))
  const channel = await gate.ports.openChannel(access)
  if (!channel) return serviceDown(gate, 'running')
  try {
    return afterCommit(gate, await rollForward(runnerPorts(gate, channel), channel, journal))
  } catch {
    return serviceDown(gate, 'running')
  } finally {
    channel.close()
  }
}

/** A previous attempt that never reached its end counts as a failed one. */
function interrupted(gate: Gate, previous: MigrationJournal | null): MigrationJournal | null {
  if (previous?.state !== 'running') return previous
  const version = gate.ports.runner.desktopVersion
  const attempts = { ...previous.attempts, [version]: (previous.attempts[version] ?? 0) + 1 }
  const failure = { step: previous.steps.at(-1)?.step ?? 'preflight', code: 'interrupted' }
  const aborted = withState({ ...previous, attempts }, 'aborted', isoNow(gate), failure)
  writer(gate).write(aborted)
  return aborted
}

function afterRun(gate: Gate, outcome: RunOutcome): Promise<LocalRuntimeMode> {
  if (outcome.kind !== 'aborted') return afterCommit(gate, outcome)
  const { failure } = outcome.journal
  return decide(gate, 'in-app', {
    mode: 'in-app',
    migration: 'failed',
    ...(failure ? { failure } : {}),
    ...(outcome.limits ? { notice: 'limits' as const, limits: outcome.limits } : {}),
    // Only a plan refusal or the time budget asks the user to change data; any other failure shows as failed.
    ...(!outcome.limits &&
    (outcome.refusal || failure?.step === 'plan' || outcome.code === 'budget')
      ? { refusal: outcome.refusal ?? { code: outcome.code } }
      : {}),
  })
}

/**
 * Locked Retry, from local facts alone: a service that answers in standby
 * with both features means the pre-window gate can move This Mac now
 * (`relaunch`); otherwise the service setup runs again (`setup`).
 */
async function lockedRetry(gate: Gate): Promise<'relaunch' | 'setup'> {
  const { access } = gate.ports
  const channel = access ? await gate.ports.openChannel(access) : null
  if (!channel) return 'setup'
  try {
    const local = await channel.call('machine.local', undefined)
    const lock = local.ownerLock
    const standby = lock?.standby === true && lock.holder !== 'daemon'
    if (!standby || !hasLocalServiceFeatures(local.features)) return 'setup'
    // The next launch moves This Mac only with the install record; write it from what the
    // authenticated service says, or the relaunch would land on the same lock.
    if (!hasLocalServiceFeatures(gate.ports.recordedFeatures() ?? undefined)) {
      if (!gate.ports.recordService) return 'setup'
      gate.ports.recordService({ version: local.hostVersion, machineId: local.machineId })
    }
    return 'relaunch'
  } catch {
    return 'setup'
  } finally {
    channel.close()
  }
}

async function migrate(gate: Gate, plan: Extract<LaunchPlan, { kind: 'migrate' }>) {
  const fingerprint = gate.ports.fingerprint?.()
  const now = gate.ports.runner.now()
  const remembered = rememberedRefusal(gate.ports.migrationDir, plan.previous, fingerprint, now)
  if (remembered) return decide(gate, 'in-app', remembered)
  const previous = interrupted(gate, plan.previous)
  const { access } = gate.ports
  const channel =
    access && !gate.quitting.signal.aborted ? await gate.ports.openChannel(access) : null
  if (!channel) return decide(gate, 'in-app', { mode: 'in-app', migration: 'waiting' })
  try {
    const local = await channel.call('machine.local', undefined)
    const lock = local.ownerLock
    const standby = lock?.standby === true && lock.holder !== 'daemon'
    if (!hasLocalServiceFeatures(local.features) || !standby)
      return decide(gate, 'in-app', {
        mode: 'in-app',
        migration: standby ? 'not-needed' : 'waiting',
      })
    publish(gate, { mode: 'in-app', migration: 'running', step: 'preflight' })
    const outcome = await runMigration(runnerPorts(gate, channel), {
      previous,
      machineId: local.machineId,
    })
    const mode = await afterRun(gate, outcome)
    // Only a stable plan refusal is remembered; a transient failure (owner.index) is not.
    const stable = outcome.kind === 'aborted' && (outcome.refusal || outcome.limits)
    if (stable && outcome.journal.failure?.step === 'plan' && fingerprint)
      writeRefusalMemo(gate.ports.migrationDir, {
        migrationId: outcome.journal.migrationId,
        fingerprint,
        at: now,
        status: gate.status,
      })
    return mode
  } finally {
    channel.close()
  }
}

/** Whether Desktop's owner key opens the running service's owner socket. */
async function ownerKeyOpens(gate: Gate): Promise<boolean> {
  const { access } = gate.ports
  const channel =
    access && !gate.quitting.signal.aborted ? await gate.ports.openChannel(access) : null
  channel?.close()
  return !!channel
}

/** In-app with `status`, past the locked policy: the lock screen could not clear it. */
function inAppUnlocked(gate: Gate, status: LocalMachineStatus): LocalRuntimeMode {
  publish(gate, { ...status, mode: 'in-app' })
  gate.ports.decide('in-app', gate.ports.access ?? gate.ports.unreachable)
  return 'in-app'
}

/**
 * Another running service, under the locked policy. Desktop's owner key must
 * open it for either answer: with nothing to move it is adopted as This Mac's
 * service (no import), and a pending merge locks for the consent. Otherwise
 * Continue setup could not authenticate, so This Mac stays in-app with the
 * other-service notice.
 */
async function otherService(gate: Gate, status: LocalMachineStatus): Promise<LocalRuntimeMode> {
  if (!(await ownerKeyOpens(gate))) return inAppUnlocked(gate, status)
  if (status.migration === 'consent-needed') return decide(gate, 'in-app', status)
  return decide(gate, 'daemon', { mode: 'daemon', migration: 'not-needed' })
}

const otherServiceStatus = (status: LocalMachineStatus) =>
  status.notice === 'other-daemon' &&
  (status.migration === 'not-needed' || status.migration === 'consent-needed')

async function decideAndRun(gate: Gate): Promise<LocalRuntimeMode> {
  const plan = decideLaunch(await facts(gate.ports, readJournal(gate.ports.migrationDir)))
  if (plan.kind === 'in-app' && gate.ports.locked && otherServiceStatus(plan.status))
    return otherService(gate, plan.status)
  if (plan.kind === 'in-app') return decide(gate, 'in-app', plan.status)
  if (plan.kind === 'daemon') return decide(gate, 'daemon', plan.status)
  if (plan.kind === 'resume') return resume(gate, plan.journal)
  return migrate(gate, plan)
}

/**
 * Anything unforeseen, deciding included: in-app is safe only while no commit
 * was asked for. A journal this code cannot read may be past it, so it is not.
 */
async function run(gate: Gate): Promise<LocalRuntimeMode> {
  try {
    return await decideAndRun(gate)
  } catch {
    const read = readJournal(gate.ports.migrationDir)
    if (read.kind === 'unreadable') return serviceDown(gate, 'running')
    const state = journalOf(read)?.state
    if (state === 'commit-requested' || state === 'committed') return serviceDown(gate, 'running')
    return failed(gate, read.kind === 'none' ? 'not-needed' : 'failed')
  }
}

/** Anything unforeseen before a commit: in-app as before, never locked (nothing to retry). */
function failed(gate: Gate, migration: 'not-needed' | 'failed' = 'failed'): LocalRuntimeMode {
  publish(gate, { mode: 'in-app', migration })
  gate.ports.decide('in-app', gate.ports.unreachable)
  return 'in-app'
}

/**
 * A quit while the gate runs: before `commit-requested` the attempt aborts;
 * after it the commit finishes, bounded, or rolls forward next launch.
 */
function quit(gate: Gate): Promise<void> {
  gate.quitting.abort('quit')
  const { running } = gate
  if (!running) return Promise.resolve()
  let timer: ReturnType<typeof setTimeout> | undefined
  const bound = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, QUIT_AFTER_COMMIT_MS)
    timer.unref?.()
  })
  const settled = running.then(
    () => undefined,
    () => undefined,
  )
  return Promise.race([settled, bound]).finally(() => clearTimeout(timer))
}

export function createLaunchGate(ports: GatePorts) {
  const gate: Gate = {
    ports,
    status: { mode: 'in-app', migration: 'not-needed' },
    listeners: new Set(),
    quitting: new AbortController(),
    running: null,
  }
  const actionPorts = {
    ...ports,
    writer: () => writer(gate),
    published: (next: LocalMachineStatus['migration']) =>
      publish(gate, { ...gate.status, migration: next }),
  }
  return {
    status: (): LocalMachineStatus => gate.status,
    onStatus(listener: (status: LocalMachineStatus) => void): () => void {
      gate.listeners.add(listener)
      return () => gate.listeners.delete(listener)
    },
    run(): Promise<LocalRuntimeMode> {
      gate.running ??= run(gate)
      return gate.running
    },
    retry: (): Promise<ActionResult> => retryMigration(actionPorts),
    lockedRetry: () => lockedRetry(gate),
    /** The caller's own failure around `run()`: decides once, as `run()` would on an error. */
    fail: (): LocalRuntimeMode => failed(gate, 'failed'),
    consent: (): Promise<ActionResult> => consentMigration(actionPorts),
    quit: () => quit(gate),
    /** The installer set up Desktop's service while in-app: the next launch moves This Mac. */
    serviceInstalled(): void {
      const waiting = gate.status.mode === 'in-app' || gate.status.blocked?.reason === 'setup'
      if (waiting && gate.status.migration === 'not-needed')
        publish(gate, { ...gate.status, migration: 'waiting' })
    },
  }
}

export type LaunchGate = ReturnType<typeof createLaunchGate>

/** No service is needed once the journal reads `committed`; any call is a bug. */
const NO_CHANNEL: OwnerChannel = {
  machineId: '',
  call: () => Promise.reject(new Error('No owner channel after the commit.')),
  close: () => {},
}
