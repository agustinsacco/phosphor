import { useCallback, useEffect, useState } from 'react'
import type { RecoveredDrafts as RecoveredList, RecoveredDraftView } from '@shared/models'
import { ipcErrorText } from '@shared/errors'
import { Button } from '@/components/form'
import { usePlatform } from '@/platform/Platform'
import { fillDraftCopy, quietDraftRevision } from '@/stores/drafts'
import { promptChoice } from '@/stores/prompt'

/**
 * Drafts This Mac's move had no lane or folder for. Restore copies one into
 * This Mac's home composer (refused unless it is empty and idle); the record
 * stays, and its row then offers Remove from list. Discard asks first. Shown
 * only where this device keeps prefs of its own, and only while any remain.
 */
const CLEAR_FIRST = 'Clear the composer first, then restore this draft.'
const IMAGES_MISSING =
  'Some images couldn’t be loaded, so the draft was not restored. Try Restore again.'

/**
 * Copies the record into the home composer. Returns what to tell the user, or
 * the copy's save: true once it landed with every image.
 */
async function restoreRecovered(
  id: string,
  homeKey: string,
): Promise<string | { saved: Promise<boolean> }> {
  const revision = quietDraftRevision(homeKey)
  if (revision === null) return CLEAR_FIRST
  const copy = await window.phosphor.invoke('app:recoveredDraftAction', { id, action: 'restore' })
  if (!copy.ok || !copy.key || !copy.draft) return copy.message ?? 'That did not work.'
  const filled = await fillDraftCopy(copy.key, copy.draft, revision)
  if (filled === 'changed') return CLEAR_FIRST
  return filled === 'images' ? IMAGES_MISSING : filled
}

const NOT_SAVED = 'The restored draft could not be saved with all its images. Restore it again.'

/** Discard, before any Restore, asks first. */
async function confirmDiscard(draft: RecoveredDraftView): Promise<boolean> {
  const choice = await promptChoice({
    title: 'Discard this recovered draft?',
    message: `“${draft.firstLine || 'Untitled draft'}” from ${draft.folder} is deleted.`,
    choices: [{ value: 'discard', label: 'Discard draft', primary: true }],
  })
  return choice === 'discard'
}

type RestoredRow = 'saving' | 'saved'

/** Restored rows: 'saving' until the copy's save lands, then 'saved' (Remove from list). */
function useRestoredRows() {
  const [rows, setRows] = useState<ReadonlyMap<string, RestoredRow>>(new Map())
  const mark = (id: string, state: RestoredRow | null) =>
    setRows((current) => {
      const next = new Map(current)
      if (state) next.set(id, state)
      else next.delete(id)
      return next
    })
  return [rows, mark] as const
}

function RecoveredDraftList() {
  const [list, setList] = useState<RecoveredList | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [restored, mark] = useRestoredRows()
  const load = useCallback(async () => {
    try {
      // A shell or fake that does not answer the channel resolves no list: no section.
      const next = (await window.phosphor.invoke('app:recoveredDrafts')) as
        Partial<RecoveredList> | undefined
      setList(next && Array.isArray(next.drafts) ? (next as RecoveredList) : null)
    } catch (error) {
      setMessage(`Could not read recovered drafts: ${ipcErrorText(error)}`)
    }
  }, [])
  useEffect(() => {
    void load()
  }, [load])

  const restore = async (draft: RecoveredDraftView) => {
    if (!list?.homeKey) return
    try {
      const outcome = await restoreRecovered(draft.id, list.homeKey)
      if (typeof outcome === 'string') return setMessage(outcome)
      setMessage(null)
      mark(draft.id, 'saving')
      const saved = await outcome.saved
      mark(draft.id, saved ? 'saved' : null)
      if (!saved) setMessage(NOT_SAVED)
    } catch (error) {
      setMessage(ipcErrorText(error))
    }
  }
  const discard = async (draft: RecoveredDraftView) => {
    if (await confirmDiscard(draft)) await act(draft, 'discard')
  }
  const act = async (draft: RecoveredDraftView, action: 'discard') => {
    try {
      const result = await window.phosphor.invoke('app:recoveredDraftAction', {
        id: draft.id,
        action,
      })
      setMessage(result.ok ? null : (result.message ?? 'That did not work.'))
    } catch (error) {
      setMessage(ipcErrorText(error))
    }
    await load()
  }

  if (!list?.drafts.length) return null
  return (
    <section
      aria-label="Recovered drafts"
      className="border-border bg-bg-secondary mx-auto mt-4 w-full max-w-3xl space-y-2 rounded-md border px-4 py-3 text-sm"
    >
      <h2 className="font-medium">Recovered drafts ({list.drafts.length})</h2>
      <p className="text-text-secondary">
        These drafts had no folder or lane after the move. Restore one into the composer, or discard
        it. A restored draft stays here until you remove it from the list.
      </p>
      {message && <p role="alert">{message}</p>}
      <ul className="space-y-1">
        {list.drafts.map((draft) => (
          <RecoveredDraftRow
            key={draft.id}
            draft={draft}
            canRestore={!!list.homeKey}
            restored={restored.get(draft.id) ?? null}
            onRestore={() => void restore(draft)}
            onDiscard={() => void discard(draft)}
            onRemove={() => void act(draft, 'discard')}
          />
        ))}
      </ul>
    </section>
  )
}

function RecoveredDraftRow(props: {
  draft: RecoveredDraftView
  canRestore: boolean
  restored: RestoredRow | null
  onRestore: () => void
  onDiscard: () => void
  onRemove: () => void
}) {
  return (
    <li className="flex items-center gap-3">
      <span className="text-text-secondary shrink-0">{props.draft.folder}</span>
      <span className="min-w-0 flex-1 truncate">{props.draft.firstLine || 'Untitled draft'}</span>
      {props.restored ? (
        <>
          <span className="text-text-secondary">Restored</span>
          {props.restored === 'saved' && (
            <Button size="xs" onClick={props.onRemove}>
              Remove from list
            </Button>
          )}
        </>
      ) : (
        <>
          <Button size="xs" disabled={!props.canRestore} onClick={props.onRestore}>
            Restore
          </Button>
          <Button size="xs" onClick={props.onDiscard}>
            Discard
          </Button>
        </>
      )}
    </li>
  )
}

export function RecoveredDrafts() {
  const platform = usePlatform()
  if (!platform.recoveredDrafts) return null
  return <RecoveredDraftList />
}
