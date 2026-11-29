import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { atomicRecord, readBounded } from '@phosphor/session-runtime/host-install/files'
import { ROUTINES_CONSISTENT, snapshotSqlite } from './backup'
import { plannedLanes } from './plan'
import type { PlanFacts } from './plan-facts'
import { MEMO_TTL_MS } from './refusal-memo'
import type { RunnerPorts } from './runner'

/**
 * What the move would take, from Desktop's own scan with no service: the
 * launch gate checks it against the service's limits before it locks This
 * Mac, so a Mac over them keeps running in-app wherever the service stands.
 * Routines are read from a consistent snapshot of the live database, as the
 * backup takes it. The counts are kept in `inventory.json` with the move's
 * input fingerprint and reused for a day while it is unchanged.
 */

export const INVENTORY_MEMO = 'inventory.json'

interface Counts {
  folders: number
  lanes: number
}

function remembered(migrationDir: string, fingerprint: string, now: number): Counts | null {
  try {
    const memo = JSON.parse(readBounded(join(migrationDir, INVENTORY_MEMO), 4096)) as {
      fingerprint?: unknown
      at?: unknown
      folders?: unknown
      lanes?: unknown
    }
    const fresh =
      memo.fingerprint === fingerprint &&
      typeof memo.at === 'number' &&
      now - memo.at >= 0 &&
      now - memo.at < MEMO_TTL_MS
    return fresh && typeof memo.folders === 'number' && typeof memo.lanes === 'number'
      ? { folders: memo.folders, lanes: memo.lanes }
      : null
  } catch {
    return null
  }
}

export async function scanInventory(input: {
  readonly scan: RunnerPorts['scan']
  readonly migrationDir: string
  /** Desktop's live routines database. */
  readonly routinesFile: string
  /** The move's input fingerprint (`fingerprint.ts`); without one nothing is reused. */
  readonly fingerprint?: string
  readonly now?: number
}): Promise<Counts> {
  const now = input.now ?? Date.now()
  const reused = input.fingerprint ? remembered(input.migrationDir, input.fingerprint, now) : null
  if (reused) return reused
  const backupDir = join(input.migrationDir, 'inventory')
  rmSync(backupDir, { recursive: true, force: true })
  mkdirSync(backupDir, { recursive: true, mode: 0o700 })
  try {
    const consistent = join(backupDir, ROUTINES_CONSISTENT)
    const facts: PlanFacts = await input.scan({
      migrationId: '00000000-0000-4000-8000-000000000000',
      machineId: '',
      backupDir,
      routinesCopy: snapshotSqlite(input.routinesFile, consistent) ? consistent : null,
    })
    const counts = { folders: facts.folders.length, lanes: plannedLanes(facts).length }
    if (input.fingerprint)
      atomicRecord(
        join(input.migrationDir, INVENTORY_MEMO),
        { version: 1, fingerprint: input.fingerprint, at: now, ...counts },
        0o600,
      )
    return counts
  } finally {
    rmSync(backupDir, { recursive: true, force: true })
  }
}
