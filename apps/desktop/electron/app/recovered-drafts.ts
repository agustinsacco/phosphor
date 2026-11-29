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
  now?: () => number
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

/** Whether the saved draft `saved` holds `draft`: its text and the same images. */
function holds(saved: ComposerDraftRecord | undefined, draft: RecoveredDraft): boolean {
  if (!saved || saved.text !== draft.text) return false
  const want = blobIdsOf([draft])
  const have = new Set(blobIdsOf([saved]))
  return want.length === have.size && want.every((id) => have.has(id))
}

export type RecoveredDraftAction = 'restore' | 'finish-restore' | 'discard'

/**
 * `restore` saves a copy, stamped now so the draft cap keeps it, into This
 * Mac's empty home draft and reads it back; the record stays. The composer
 * then takes it and asks `finish-restore`, which drops the record only while
 * the home draft still holds it. `discard` drops it with the images nothing
 * else holds.
 */
export async function actOnRecoveredDraft(
  deps: RecoveredDraftDeps,
  request: { id: string; action: RecoveredDraftAction },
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
  if (request.action === 'finish-restore') {
    if (!holds(current, draft))
      return { ok: false, message: 'The composer no longer holds this draft, so it was kept.' }
    deps.setRecovered(rest)
    return { ok: true }
  }
  const empty = !current || (!current.text.trim() && !current.attachments.length)
  if (!empty && !holds(current, draft)) return { ok: false, message: 'Clear the composer first.' }
  const { workspacePath: _, ...record } = draft
  const placed = { ...record, key, updatedAt: (deps.now ?? Date.now)() }
  // Blobs the save pruned that the record still holds are not among these.
  const pruned = deps.setDraft(placed)
  if (pruned.length) await deps.deleteBlobs(pruned)
  if (!holds(deps.getDrafts()[key], draft))
    return { ok: false, message: 'The draft could not be saved to the composer, so it was kept.' }
  return { ok: true, key, draft: placed }
}
