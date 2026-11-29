import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const ABORTED_MOVE_ID = '6f09da93-f1bd-4df4-a3c0-1a1ca828eda2'

/** The exact bytes a Host's `abort` leaves for a move that never reached `verify`. */
export function abortedBeforeVerifyRecord(migrationId = ABORTED_MOVE_ID): string {
  const record = {
    version: 1,
    migrationId,
    state: 'aborted',
    sourceSchema: 8,
    sourceGeneration: 'harbor-generation-1',
    desktopVersion: '1.2.3',
  }
  return JSON.stringify(record) + '\n'
}

/** Writes that history at `<state>/brain-handover/<id>/state.json`; returns the move folder. */
export function writeAbortedBeforeVerify(state: string, migrationId = ABORTED_MOVE_ID): string {
  const move = join(state, 'brain-handover', migrationId)
  mkdirSync(move, { recursive: true, mode: 0o700 })
  writeFileSync(join(move, 'state.json'), abortedBeforeVerifyRecord(migrationId), { mode: 0o600 })
  return move
}
