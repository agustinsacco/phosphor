import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { plannedLanes } from './plan'
import type { PlanFacts } from './plan-facts'
import type { RunnerPorts } from './runner'

/**
 * What the move would take, from Desktop's own scan with no service: the
 * launch gate checks it against the service's limits before it locks This
 * Mac, so a Mac over them keeps running in-app wherever the service stands.
 * Routine-owned lanes come from the live routines database (`routinesFile`).
 */
export async function scanInventory(input: {
  readonly scan: RunnerPorts['scan']
  readonly migrationDir: string
  /** Desktop's live routines database. */
  readonly routinesFile: string
}): Promise<{ folders: number; lanes: number }> {
  const backupDir = join(input.migrationDir, 'inventory')
  rmSync(backupDir, { recursive: true, force: true })
  mkdirSync(backupDir, { recursive: true, mode: 0o700 })
  try {
    const facts: PlanFacts = await input.scan({
      migrationId: '00000000-0000-4000-8000-000000000000',
      machineId: '',
      backupDir,
      routinesCopy: existsSync(input.routinesFile) ? input.routinesFile : null,
    })
    return { folders: facts.folders.length, lanes: plannedLanes(facts).length }
  } finally {
    rmSync(backupDir, { recursive: true, force: true })
  }
}
