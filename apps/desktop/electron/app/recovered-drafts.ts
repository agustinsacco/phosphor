import { createHash } from 'node:crypto'
import { basename } from 'node:path'
import type { ComposerDraftRecord, RecoveredDraftResult, RecoveredDrafts } from '@shared/models'
import { blobIdsOf } from '../prefs-utils'

/**
 * Drafts This Mac's move had no lane or folder for (`prefs.recoveredDrafts`):
 * each kept whole, with its images, until the user restores it into This
 * Mac's home composer or discards it. Their blobs count as referenced, so no
 * draft cleanup deletes them while a record holds them.
 */

export type RecoveredDraft = ComposerDraftRecord

export interface RecoveredDraftDeps {
  getRecovered: () => RecoveredDraft[]
  setRecovered: (list: RecoveredDraft[]) => void
  getDrafts: () => Record<string, ComposerDraftRecord>
  /** Saves one draft; returns the blob ids its prune dropped. */
  setDraft: (draft: ComposerDraftRecord) => string[]
  deleteBlobs: (ids: string[]) => Promise<void>
  /** `home:host:<machineId>/machine`, or null before This Mac has a machine id. */
  homeKey: () => string | null
}

const identity = (d: RecoveredDraft) => `${d.key}\0${d.updatedAt ?? 0}\0${d.text}`
const idOf = (d: RecoveredDraft) =>
  createHash('sha256').update(identity(d)).digest('hex').slice(0, 16)

/** `existing` then `added`, without the same draft twice (a replayed re-key adds it again). */
export function mergeRecovered(
  existing: readonly RecoveredDraft[] | undefined,
  added: readonly RecoveredDraft[],
): RecoveredDraft[] {
  const seen = new Set<string>()
  return [...(existing ?? []), ...added].filter((d) => {
    const id = identity(d)
    if (seen.has(id)) return false
    seen.add(id)
    return true
  })
}

export function recoveredBlobIds(list: readonly RecoveredDraft[] | undefined): Set<string> {
  return new Set(blobIdsOf([...(list ?? [])]))
}

function folderOf(d: RecoveredDraft): string {
  const path = d.workspacePath ?? (d.key.startsWith('home:') ? d.key.slice(5) : '')
  return basename(path) || 'Unknown folder'
}

export function listRecoveredDrafts(deps: RecoveredDraftDeps): RecoveredDrafts {
  return {
    homeKey: deps.homeKey(),
    drafts: deps.getRecovered().map((d) => ({
      id: idOf(d),
      folder: folderOf(d),
      firstLine:
        d.text
          .split('\n')
          .find((line) => line.trim())
          ?.trim() ?? '',
      updatedAt: d.updatedAt ?? 0,
    })),
  }
}

/** Restore moves the record (and its blob ids) into This Mac's empty home draft; discard drops it. */
export async function actOnRecoveredDraft(
  deps: RecoveredDraftDeps,
  request: { id: string; action: 'restore' | 'discard' },
): Promise<RecoveredDraftResult> {
  const list = deps.getRecovered()
  const draft = list.find((d) => idOf(d) === request.id)
  if (!draft) return { ok: false, message: 'That draft is no longer recovered.' }
  const rest = list.filter((d) => d !== draft)
  if (request.action === 'discard') {
    deps.setRecovered(rest)
    const held = new Set([...recoveredBlobIds(rest), ...blobIdsOf(Object.values(deps.getDrafts()))])
    await deps.deleteBlobs(blobIdsOf([draft]).filter((id) => !held.has(id)))
    return { ok: true }
  }
  const key = deps.homeKey()
  if (!key) return { ok: false, message: 'This Mac’s home is not ready yet.' }
  const current = deps.getDrafts()[key]
  if (current && (current.text.trim() || current.attachments.length))
    return { ok: false, message: 'Clear the composer first.' }
  const { workspacePath: _, ...record } = draft
  const placed = { ...record, key }
  // The record leaves the list only after the home draft holds its blob ids.
  const pruned = deps.setDraft(placed)
  deps.setRecovered(rest)
  if (pruned.length) await deps.deleteBlobs(pruned)
  return { ok: true, key, draft: placed }
}
