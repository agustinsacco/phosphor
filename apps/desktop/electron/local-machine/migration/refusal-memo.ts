import { join } from 'node:path'
import type { LocalMachineStatus } from '@phosphor/shared/ipc'
import { atomicRecord, readBounded } from '@phosphor/session-runtime/host-install/files'
import type { MigrationJournal } from './journal'

/**
 * The last plan refusal and the fingerprint of the inputs it was refused
 * from (`<userData>/daemon-migration/refusal.json`). While the inputs are
 * unchanged and the user has not pressed Retry, a launch shows that refusal
 * again instead of taking a backup, scanning and planning to reach it.
 */

export const REFUSAL_MEMO = 'refusal.json'
const MEMO_MAX_BYTES = 256 * 1024

export interface RefusalMemo {
  readonly version: 1
  readonly migrationId: string
  readonly fingerprint: string
  readonly status: LocalMachineStatus
}

export function writeRefusalMemo(migrationDir: string, memo: Omit<RefusalMemo, 'version'>) {
  atomicRecord(join(migrationDir, REFUSAL_MEMO), { version: 1, ...memo }, 0o600)
}

/** The remembered refusal when `previous` is that plan refusal, unretried, from the same inputs. */
export function rememberedRefusal(
  migrationDir: string,
  previous: MigrationJournal | null,
  fingerprint: string | undefined,
): LocalMachineStatus | null {
  if (!fingerprint || previous?.state !== 'aborted' || previous.retryRequested) return null
  if (previous.failure?.step !== 'plan') return null
  try {
    const memo = JSON.parse(
      readBounded(join(migrationDir, REFUSAL_MEMO), MEMO_MAX_BYTES),
    ) as RefusalMemo
    return memo.version === 1 &&
      memo.migrationId === previous.migrationId &&
      memo.fingerprint === fingerprint
      ? memo.status
      : null
  } catch {
    return null
  }
}
