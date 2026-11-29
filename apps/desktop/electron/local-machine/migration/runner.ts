import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { OwnerCallError } from '@phosphor/host-client/owner'
import { HOST_LIMITS } from '@phosphor/shared/host-protocol'
import type { OwnerIndex, OwnerLaneRow } from '@phosphor/shared/host-protocol-owner'
import type { LocalMachineLimits, LocalMachineRefusal } from '@phosphor/shared/ipc'
import { canonicalJson, sha256Hex } from '@phosphor/session-runtime/ops/redact'
import { BackupFailed, backupDirFor, backupUserData, readBackupManifest } from './backup'
import { rollForward, type CommitOutcome, type CommitPorts } from './commit'
import {
  IMPORT_STEPS,
  newJournal,
  withState,
  withStep,
  type MigrationFailure,
  type MigrationJournal,
  type MigrationStep,
} from './journal'
import type { OwnerChannel } from './owner-channel'
import { buildPlan, sectionHash, writePlan, type MigrationPlan } from './plan'
import type { PlanFacts } from './plan-facts'
import type { ArchiveListing } from './scan'
import { readMigrationBackup } from '../../prefs/migration-config'
import { unplannedMarks } from './reconcile'
import { draftsAccounted, rekeyDevice } from './rekey'
import { refusalDetail } from './refusal'
import { countRoutines } from './scan-routines'
import { gateCode, verifyMigration, type VerifyPorts } from './verify'
import { takeWitness, writeWitness, readWitness } from './witness'

/**
 * Steps 1-13 of This Mac's move onto its Phosphor service, then the commit
 * (`commit.ts`). Every step is journaled before the next starts, so a crash
 * anywhere converges: before `commit-requested` the next launch aborts the
 * staged attempt and Desktop stays in-app; from `commit-requested` on it only
 * rolls forward. The whole run before the commit point has a 120 s budget and
 * a quit, both of which abort before the commit point and never after it.
 */

export const MIGRATION_BUDGET_MS = 120_000

export interface RunnerPorts extends CommitPorts {
  readonly owner: OwnerChannel
  readonly desktopVersion: string
  /** `routines.sqlite`, or the dev build's own file name. */
  readonly routinesFile: string
  readonly newId: () => string
  readonly scan: (input: {
    migrationId: string
    machineId: string
    backupDir: string
    routinesCopy: string | null
    /** The budget or quit; the scan stops at its next step once it aborts. */
    readonly signal?: AbortSignal
  }) => Promise<PlanFacts>
  readonly archives: () => Promise<ArchiveListing>
  readonly verify: Omit<
    VerifyPorts,
    'witnessNow' | 'copiedRoutines' | 'liveRoutines' | 'copiedRuns' | 'liveRuns'
  >
  readonly desktop: { readonly agentDir: string; readonly sessionsRoot: string }
  readonly budgetMs?: number
  /** Aborts when the user quits during the gate. */
  readonly quit: AbortSignal
}

export type RunOutcome =
  | CommitOutcome
  | {
      readonly kind: 'aborted'
      readonly journal: MigrationJournal
      readonly code: string
      readonly limits?: LocalMachineLimits
      readonly refusal?: LocalMachineRefusal
    }

/** A step that cannot go on; `code` is the journal's fixed failure code. */
export class StepFailed extends Error {
  constructor(
    readonly code: string,
    /** With `limits`: the counts the plan refused. */
    readonly limits?: LocalMachineLimits,
    /** What a plan refusal names, for the in-app notice. */
    readonly refusal?: LocalMachineRefusal,
  ) {
    super(`The migration stopped (${code}).`)
    this.name = 'StepFailed'
  }
}

interface Run {
  readonly ports: RunnerPorts
  /** The attempt before this one; an aborted one's backup goes once this one's is written. */
  readonly previous: MigrationJournal | null
  readonly signal: AbortSignal
  readonly backupDir: string
  journal: MigrationJournal
}

const iso = (ports: RunnerPorts) => new Date(ports.now()).toISOString()

function save(run: Run, journal: MigrationJournal) {
  run.journal = journal
  run.ports.writer.write(journal)
}

/** `work`, or a rejection as soon as the budget runs out or the user quits. */
function guarded<T>(signal: AbortSignal, work: Promise<T>): Promise<T> {
  if (signal.aborted) return Promise.reject(new StepFailed(String(signal.reason)))
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(new StepFailed(String(signal.reason)))
    signal.addEventListener('abort', stop, { once: true })
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop))
  })
}

async function step<T>(
  run: Run,
  name: MigrationStep,
  work: () => Promise<{ value: T; digest?: string }>,
): Promise<T> {
  run.ports.onStep?.(name)
  run.ports.crash?.(name, 'before')
  save(run, withStep(run.journal, name, 'pending', iso(run.ports)))
  const { value, digest } = await guarded(run.signal, work())
  save(run, withStep(run.journal, name, 'done', iso(run.ports), digest))
  run.ports.crash?.(name, 'after')
  return value
}

async function indexPages(owner: OwnerChannel): Promise<OwnerIndex> {
  const first = await owner.call('owner.index', {})
  const lanes: OwnerLaneRow[] = [...first.lanes]
  let next = first.next
  while (next) {
    const page = await owner.call('owner.index', { after: next })
    lanes.push(...page.lanes)
    next = page.next
  }
  return { ...first, lanes, next: undefined }
}

/** The lanes the service already has, by session file: a re-migration keeps their ids. */
async function serviceLaneIds(owner: OwnerChannel): Promise<Record<string, string>> {
  const { lanes } = await indexPages(owner)
  return Object.fromEntries(
    lanes.flatMap((row) => (row.sessionFile ? [[row.sessionFile, row.laneId]] : [])),
  )
}

async function stage(run: Run, plan: MigrationPlan): Promise<void> {
  const { owner } = run.ports
  const { migrationId } = run.journal
  for (const name of IMPORT_STEPS) {
    const section = plan.sections[name]
    if (!section) continue
    const hash = sectionHash(section)
    await step(run, name, async () => {
      await owner.call('owner.migrate.import', { migrationId, hash, ...section })
      return { value: undefined, digest: hash }
    })
  }
}

async function verify(run: Run, plan: MigrationPlan, archives: ArchiveListing) {
  const { ports, backupDir } = run
  const live = join(ports.userData, ports.routinesFile)
  const copy = plan.sections.routines?.database
  const count = (path: string | undefined, table: 'routines' | 'runs') =>
    path && ports.verify.exists(path) ? countRoutines(path, table) : 0
  const index = await indexPages(ports.owner)
  const result = await verifyMigration(
    {
      plan,
      journal: run.journal,
      index,
      witness: readWitness(backupDir),
      archives,
      desktop: ports.desktop,
      signal: run.signal,
    },
    {
      ...ports.verify,
      witnessNow: () => takeWitness(plan.witness),
      copiedRoutines: () => (copy ? countRoutines(copy) : 0),
      liveRoutines: () => count(live, 'routines'),
      copiedRuns: () => (copy ? countRoutines(copy, 'runs') : 0),
      liveRuns: () => count(live, 'runs'),
    },
  )
  if (!result.ok) throw new StepFailed(gateCode(result.gate))
  return { value: undefined }
}

/** Steps 1-12, staged and verified; throws `StepFailed` (or any error) to abort. */
async function prepare(run: Run): Promise<void> {
  const { ports, backupDir } = run
  const { migrationId } = run.journal
  const machineId = run.journal.machineId ?? ''
  await step(run, 'preflight', async () => ({ value: undefined }))
  const manifest = await step(run, 'backup', async () => {
    // A previous attempt whose own backup never finished has nothing worth keeping.
    if (!previousBackupComplete(run)) pruneAborted(run)
    const made = backupUserData({
      userData: ports.userData,
      backupDir,
      migrationId,
      routinesFile: ports.routinesFile,
    })
    return { value: made, digest: sha256Hex(canonicalJson(made)) }
  })
  pruneAborted(run)
  const plan = await step(run, 'plan', async () => {
    const routinesCopy = manifest.routines ? join(backupDir, manifest.routines.name) : null
    const facts = await ports.scan({
      migrationId,
      machineId,
      backupDir,
      routinesCopy,
      signal: run.signal,
    })
    for (const [source, count] of Object.entries(facts.incomplete))
      ports.log('migration.incomplete', { source, count })
    const built = buildPlan(facts, await serviceLaneIds(ports.owner))
    const outside = unplannedMarks(facts, built)
    if (outside.pins + outside.markers > 0) ports.log('migration.unplanned', outside)
    const refusal = built.refusals[0] ?? draftsRefusal(run, built)
    if (refusal === 'limits')
      throw new StepFailed(refusal, {
        folders: built.expected.folders,
        lanes: built.expected.lanes,
        maxFolders: HOST_LIMITS.repositoriesPerHost,
        maxLanes: HOST_LIMITS.lanesPerHost,
      })
    if (refusal) throw new StepFailed(refusal, undefined, refusalDetail(facts, refusal))
    const digest = writePlan(backupDir, built)
    writeWitness(backupDir, takeWitness(built.witness))
    return { value: built, digest }
  })
  const archives = await ports.archives()
  await step(run, 'begin', async () => {
    await ports.owner.call('owner.migrate.begin', {
      migrationId,
      desktopVersion: ports.desktopVersion,
      ...(run.journal.merge ? { merge: true as const } : {}),
    })
    return { value: undefined }
  })
  await stage(run, plan)
  await step(run, 'verify', () => verify(run, plan, archives))
}

/** (Pre-commit) a dry run of the device re-key must give every saved draft one place. */
function draftsRefusal(run: Run, plan: MigrationPlan): 'reconcile-drafts' | undefined {
  const { ports, backupDir } = run
  const { config } = readMigrationBackup(backupDir, run.journal.migrationId, ports.routinesFile)
  const placed = rekeyDevice(config, plan, run.journal.machineId ?? '')
  return draftsAccounted(config, placed) ? undefined : 'reconcile-drafts'
}

const previousBackupComplete = (run: Run): boolean =>
  !!run.previous &&
  !!readBackupManifest(backupDirFor(run.ports.migrationDir, run.previous.migrationId))

/**
 * The previous attempt's backup, deleted only when its journal proves that
 * attempt aborted before `commit-requested` (an `aborted` journal never got
 * past it). A complete one goes once this attempt's own backup is written; an
 * incomplete one before it, so a backup that keeps failing leaves one partial.
 * Nothing else is deleted: a backup no journal accounts for stays.
 */
function pruneAborted(run: Run): void {
  const { previous, ports } = run
  if (previous?.state !== 'aborted' || previous.migrationId === run.journal.migrationId) return
  rmSync(backupDirFor(ports.migrationDir, previous.migrationId), { recursive: true, force: true })
}

function errorSummary(error: unknown): string {
  const text = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
  return text.slice(0, 500)
}

function failureOf(error: unknown, step: MigrationStep): MigrationFailure {
  if (error instanceof StepFailed || error instanceof BackupFailed)
    return { step, code: error.code }
  if (error instanceof OwnerCallError) return { step, code: `service-${error.code}` }
  return { step, code: 'internal' }
}

/** Undo a staged attempt: the service restores its begin snapshot; Desktop is untouched. */
async function abortRun(run: Run, error: unknown): Promise<RunOutcome> {
  const { ports } = run
  const pending = run.journal.steps.find((s) => s.status === 'pending')?.step ?? 'preflight'
  const failure = failureOf(error, pending)
  ports.log('migration.aborted', {
    step: failure.step,
    code: failure.code,
    // The journal keeps the code only; the local log says what an unexpected error was.
    ...(failure.code === 'internal' ? { error: errorSummary(error) } : {}),
  })
  await ports.owner
    .call('owner.migrate.abort', { migrationId: run.journal.migrationId })
    .catch(() => ports.log('migration.abort-unanswered'))
  const counted = failure.code !== 'quit'
  const version = ports.desktopVersion
  const attempts = counted
    ? { ...run.journal.attempts, [version]: (run.journal.attempts[version] ?? 0) + 1 }
    : run.journal.attempts
  const aborted = withState({ ...run.journal, attempts }, 'aborted', iso(ports), failure)
  save(run, aborted)
  const { limits, refusal } = error instanceof StepFailed ? error : {}
  return {
    kind: 'aborted',
    journal: aborted,
    code: failure.code,
    ...(limits ? { limits } : {}),
    ...(refusal ? { refusal } : {}),
  }
}

/**
 * One migration attempt from a fresh id. `previous` is the last journal (an
 * aborted, interrupted or consented attempt); its staging is aborted first
 * and its attempt counts carry over.
 */
export async function runMigration(
  ports: RunnerPorts,
  input: { previous: MigrationJournal | null; machineId: string },
): Promise<RunOutcome> {
  const { previous } = input
  if (previous)
    await ports.owner
      .call('owner.migrate.abort', { migrationId: previous.migrationId })
      .catch(() => ports.log('migration.abort-unanswered'))
  const migrationId = ports.newId()
  const budget = new AbortController()
  const timer = setTimeout(() => budget.abort('budget'), ports.budgetMs ?? MIGRATION_BUDGET_MS)
  timer.unref?.()
  const onQuit = () => budget.abort('quit')
  if (ports.quit.aborted) onQuit()
  ports.quit.addEventListener('abort', onQuit, { once: true })
  const journal = newJournal({
    migrationId,
    desktopVersion: ports.desktopVersion,
    at: iso(ports),
    attempts: previous?.attempts,
    merge: previous?.state === 'consented' || previous?.merge === true,
  })
  const run: Run = {
    ports,
    previous,
    signal: budget.signal,
    backupDir: backupDirFor(ports.migrationDir, migrationId),
    journal: { ...journal, machineId: input.machineId },
  }
  try {
    save(run, run.journal)
    try {
      await prepare(run)
      // The last chance to abort: from the next write on, only rolling forward.
      if (budget.signal.aborted) throw new StepFailed(String(budget.signal.reason))
    } catch (error) {
      return await abortRun(run, error)
    }
    ports.onStep?.('commit-request')
    ports.crash?.('commit-request', 'before')
    const at = iso(ports)
    save(
      run,
      withState(withStep(run.journal, 'commit-request', 'done', at), 'commit-requested', at),
    )
    ports.crash?.('commit-request', 'after')
  } finally {
    clearTimeout(timer)
    ports.quit.removeEventListener('abort', onQuit)
  }
  return rollForward(ports, ports.owner, run.journal)
}
