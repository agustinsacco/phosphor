import { createHash } from 'node:crypto'
import { basename } from 'node:path'
import type { ComposerDraftRecord, RecoveredDraftResult, RecoveredDrafts } from '@shared/models'
import { blobIdsOf } from '../prefs-utils'
import { LOCAL_MACHINE_LABEL } from '../local-machine/label'

/**
 * Drafts This Mac's move had no lane or folder for (`prefs.recoveredDrafts`):
 * each kept whole, with its images, until the user discards it or removes it
 * from the list after restoring a copy into This Mac's home composer. Their
 * blobs count as referenced, so no draft cleanup deletes them while a record
 * holds them; once none does, the launch-time orphan sweep deletes them.
 */

export type RecoveredDraft = ComposerDraftRecord

export interface RecoveredDraftDeps {
  getRecovered: () => RecoveredDraft[]
  setRecovered: (list: RecoveredDraft[]) => void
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

export type RecoveredDraftAction = 'restore' | 'discard'

/**
 * `restore` hands back a copy keyed to This Mac's home draft and changes
 * nothing: the composer fills itself and its own save path owns the new
 * draft. `discard` drops the record only; the launch-time orphan sweep
 * deletes any image no draft or record still references.
 */
export function actOnRecoveredDraft(
  deps: RecoveredDraftDeps,
  request: { id: string; action: RecoveredDraftAction },
): Promise<RecoveredDraftResult> {
  const list = deps.getRecovered()
  const draft = list.find((d) => idOf(d) === request.id)
  if (!draft) return Promise.resolve({ ok: false, message: 'That draft is no longer recovered.' })
  if (request.action === 'discard') {
    deps.setRecovered(list.filter((d) => d !== draft))
    return Promise.resolve({ ok: true })
  }
  const key = deps.homeKey()
  if (!key)
    return Promise.resolve({
      ok: false,
      message: `${LOCAL_MACHINE_LABEL}’s home is not ready yet.`,
    })
  const { workspacePath: _, ...record } = draft
  return Promise.resolve({ ok: true, key, draft: { ...record, key } })
}
