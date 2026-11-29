import type { ComposerDraftRecord } from '@shared/models'

/**
 * Drafts This Mac's move had no lane or folder for (`prefs.recoveredDrafts`):
 * each kept whole, with its images, until the user restores it into This
 * Mac's home composer or discards it. Their blobs count as referenced, so no
 * draft cleanup deletes them while a record holds them.
 */

export type RecoveredDraft = ComposerDraftRecord

const identity = (d: RecoveredDraft) => `${d.key}\0${d.updatedAt ?? 0}\0${d.text}`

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
  return new Set(
    (list ?? []).flatMap((d) => d.attachments.flatMap((a) => (a.blobId ? [a.blobId] : []))),
  )
}
