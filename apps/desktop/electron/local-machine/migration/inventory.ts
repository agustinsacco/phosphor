import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { ROUTINES_CONSISTENT, snapshotSqlite } from './backup'
import { plannedLanes } from './plan'
import type { PlanFacts } from './plan-facts'
import type { RunnerPorts } from './runner'

/**
 * What the move would take, from Desktop's own scan with no service: the
 * launch gate checks it against the service's limits before it locks This
 * Mac, so a Mac over them keeps running in-app wherever the service stands.
 * Routines are read from a consistent snapshot of the live database, as the
 * backup takes it. Every locked launch scans afresh; nothing is kept but the
 * scratch folder, removed when the scan ends. Once `signal` expires the scan
 * starts nothing more and its result is discarded.
 */
export async function scanInventory(input: {
  readonly scan: RunnerPorts['scan']
  readonly migrationDir: string
  /** Desktop's live routines database. */
  readonly routinesFile: string
  /** The move's budget; aborted, the scan stops at its next step and rejects. */
  readonly signal?: AbortSignal
}): Promise<{ folders: number; lanes: number }> {
  const expired = () => input.signal?.throwIfAborted()
  expired()
  const backupDir = join(input.migrationDir, 'inventory')
  rmSync(backupDir, { recursive: true, force: true })
  mkdirSync(backupDir, { recursive: true, mode: 0o700 })
  try {
    const consistent = join(backupDir, ROUTINES_CONSISTENT)
    const routinesCopy = snapshotSqlite(input.routinesFile, consistent) ? consistent : null
    expired()
    const facts: PlanFacts = await input.scan({
      migrationId: '00000000-0000-4000-8000-000000000000',
      machineId: '',
      backupDir,
      routinesCopy,
      ...(input.signal ? { signal: input.signal } : {}),
    })
    expired()
    return { folders: facts.folders.length, lanes: plannedLanes(facts).length }
  } finally {
    rmSync(backupDir, { recursive: true, force: true })
  }
}
