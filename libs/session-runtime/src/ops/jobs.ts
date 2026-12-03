/**
 * Background ops (reconcile-v2 #7): an op that can outlast its answer deadline
 * answers `Started …` with a `jobId` at once and runs here. Its state and
 * final result live in the owner's `agent_jobs` table, so `job.status` and
 * `job.list` read them; only the principal that started a job sees it. A job
 * still running when the owner stopped reads `interrupted` on the next open.
 * Living contract: docs/agent-control.md.
 */
import type { DatabaseSync } from 'node:sqlite'
import { OPS_LIMITS } from '@phosphor/shared/host-protocol-ops'
import { OP_CATALOG } from '@phosphor/shared/ops-catalog'
import { machineExecOutcome } from '@phosphor/shared/ops'
import { opCommand } from '@phosphor/shared/ops-cli'
import type { RuntimeLog } from '../file-log'
import { OpRefusal } from './builtins'
import type { OpsJobPort } from './ports'
import type { OpHandlerResult } from './types'
import { jobReaders } from './principals'
import { jobInventory } from './meta-inventory'
import { dataResult, op } from './results'

export type AgentJobState = 'running' | 'done' | 'failed' | 'interrupted'

export interface AgentJob {
  readonly jobId: string
  readonly op: string
  readonly state: AgentJobState
  /** The handler's answer when done, or why it failed. */
  readonly result: { readonly text: string; readonly data?: unknown; readonly next?: string } | null
  readonly createdAt: number
  readonly updatedAt: number
}

export interface JobStorePorts {
  readonly now: () => number
  readonly newId: () => string
  readonly log: RuntimeLog
}

/** Finished jobs older than this are pruned when a job starts. */
export const JOB_RETENTION_MS = 7 * 24 * 60 * 60 * 1000
const STATES = new Set<string>(['running', 'done', 'failed', 'interrupted'])
const LIST_LIMIT = 50

function jobFrom(row: Record<string, unknown> | undefined): AgentJob | null {
  if (!row || typeof row.id !== 'string' || typeof row.op !== 'string') return null
  if (typeof row.state !== 'string' || !STATES.has(row.state)) return null
  let result: AgentJob['result'] = null
  try {
    const parsed: unknown = typeof row.result === 'string' ? JSON.parse(row.result) : null
    if (
      parsed &&
      typeof parsed === 'object' &&
      typeof (parsed as { text?: unknown }).text === 'string'
    )
      result = parsed as AgentJob['result']
  } catch {
    result = null
  }
  return {
    jobId: row.id,
    op: row.op,
    state: row.state as AgentJobState,
    result,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  }
}

/** The reads `job.*` serve, limited to the creators' own jobs. */
function jobReads(db: DatabaseSync) {
  return {
    /** Null unless one of `creators` (job owner keys, see `jobReaders`) started it. */
    get(jobId: string, creators: string | readonly string[]): AgentJob | null {
      const keys = typeof creators === 'string' ? [creators] : creators
      return jobFrom(
        db
          .prepare(`SELECT * FROM agent_jobs WHERE id=? AND principal IN (${marks(keys)})`)
          .get(jobId, ...keys),
      )
    },
    list(creators: string | readonly string[], offset = 0, limit = LIST_LIMIT): AgentJob[] {
      const keys = typeof creators === 'string' ? [creators] : creators
      return db
        .prepare(
          `SELECT * FROM agent_jobs WHERE principal IN (${marks(keys)}) ORDER BY created_at DESC, id LIMIT ? OFFSET ?`,
        )
        .all(...keys, limit, offset)
        .flatMap((row) => jobFrom(row) ?? [])
    },
  }
}

/** A done job's result and its audit completion, in one transaction. */
function recordDone(
  db: DatabaseSync,
  finish: () => void,
  out: OpHandlerResult,
  completed?: (out: OpHandlerResult) => void,
) {
  db.exec('BEGIN IMMEDIATE')
  try {
    completed?.(out)
    finish()
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

/** The jobs port over `agent_jobs` (DDL in the owner's store), with the reads `job.*` serve. */
export function createJobStore(db: DatabaseSync, ports: JobStorePorts) {
  /** Running jobs: what aborts each, and how its audit row learns it failed. */
  const controllers = new Map<string, { abort: AbortController; failed?: (text: string) => void }>()
  db.prepare(`UPDATE agent_jobs SET state='interrupted', updated_at=? WHERE state='running'`).run(
    ports.now(),
  )
  function finish(jobId: string, state: AgentJobState, result: NonNullable<AgentJob['result']>) {
    const kept = {
      text: result.text,
      ...(result.data !== undefined ? { data: result.data } : {}),
      ...(result.next !== undefined ? { next: result.next } : {}),
    }
    db.prepare('UPDATE agent_jobs SET state=?, result=?, updated_at=? WHERE id=?').run(
      state,
      JSON.stringify(kept),
      ports.now(),
      jobId,
    )
  }
  const port: OpsJobPort = {
    async start({ creator, op: name, run, completed, failed }) {
      const jobId = ports.newId()
      const at = ports.now()
      db.prepare(`DELETE FROM agent_jobs WHERE state != 'running' AND updated_at < ?`).run(
        at - JOB_RETENTION_MS,
      )
      db.prepare(
        `INSERT INTO agent_jobs (id, principal, op, state, created_at, updated_at) VALUES (?, ?, ?, 'running', ?, ?)`,
      ).run(jobId, creator, name, at, at)
      const controller = new AbortController()
      const entry = { abort: controller, ...(failed ? { failed } : {}) }
      controllers.set(jobId, entry)
      run(controller.signal)
        .then(
          (out) => {
            if (!controller.signal.aborted)
              recordDone(db, () => finish(jobId, 'done', out), out, completed)
          },
          (error: unknown) => {
            // A cancel already recorded why; the kill that follows is not a second failure.
            if (controllers.get(jobId) !== entry) return
            const text = error instanceof Error ? error.message : String(error)
            finish(jobId, 'failed', { text })
            failed?.(text)
          },
        )
        .catch((error: unknown) => ports.log('ops', 'job record failed', { error: String(error) }))
        .finally(() => {
          if (controllers.get(jobId) === entry) controllers.delete(jobId)
        })
      return { jobId }
    },
  }
  return {
    port,
    ...jobReads(db),
    /** Stops a running job: its row reads `failed` with `Cancelled.`, then its work is aborted. */
    cancel(jobId: string): boolean {
      const entry = controllers.get(jobId)
      if (!entry) return false
      // Recorded first: if the write throws, the job stays reachable for another cancel.
      finish(jobId, 'failed', { text: 'Cancelled.' })
      controllers.delete(jobId)
      entry.abort.abort()
      entry.failed?.('Cancelled.')
      return true
    },
    /** Owner shutdown: running jobs are aborted and read `interrupted` on the next open. */
    close() {
      for (const entry of controllers.values()) entry.abort.abort()
    },
  }
}

export type JobStore = ReturnType<typeof createJobStore>

const marks = (keys: readonly string[]) => keys.map(() => '?').join(',')

function continuation(job: AgentJob): string {
  const next = job.result?.next
  if (typeof next !== 'string' || next.length > OPS_LIMITS.pageChars || !/^[\w-]+$/.test(next))
    return ''
  const spec = OP_CATALOG.find((entry) => entry.name === job.op && entry.paged)
  return spec
    ? `\nMore: phosphor ${opCommand(spec.name)} --page ${next}\nKeep any original filters and options (except the previous --page).`
    : ''
}

/** `job.status`, `job.list` and `job.cancel`, each limited to the asking principal's own jobs. */
export function jobHandlers(jobs: Pick<JobStore, 'get' | 'list' | 'cancel'>) {
  return {
    'job.status': op<{ jobId: string }>(({ jobId }, ctx) => {
      const job = jobs.get(jobId, jobReaders(ctx.principal))
      if (!job) throw new OpRefusal('forbidden', `No job ${jobId} that you started.`)
      const done = job.state === 'done' && job.result
      const failure = job.state === 'failed' && job.result ? `\n${job.result.text}` : ''
      const outcome = job.op === 'machine.exec' ? machineExecOutcome(job.result?.data) : null
      return {
        ...dataResult(job),
        text: `Job ${jobId}: ${job.state}.${done ? `${continuation(job)}\n${done.text}` : failure}`,
        // A command's output never reaches the audit; its state and exit code do.
        ...(job.op === 'machine.exec'
          ? { auditText: `Job ${jobId}: ${job.state}.${outcome ? ` ${outcome}` : ''}` }
          : {}),
      }
    }),
    'job.list': jobInventory(jobs),
    'job.cancel': op<{ jobId: string }>(({ jobId }, ctx) => {
      const job = jobs.get(jobId, jobReaders(ctx.principal))
      if (!job) throw new OpRefusal('forbidden', `No job ${jobId} that you started.`)
      if (job.op !== 'machine.exec')
        throw new OpRefusal('bad-request', 'Only machine exec jobs can be cancelled.')
      if (job.state !== 'running' || !jobs.cancel(jobId))
        return { text: `Job ${jobId} already ${job.state === 'running' ? 'stopping' : job.state}.` }
      return { text: `Cancelled job ${jobId}.` }
    }),
  }
}
