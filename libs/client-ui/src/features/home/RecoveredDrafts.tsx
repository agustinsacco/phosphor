import { useCallback, useEffect, useState } from 'react'
import type { RecoveredDrafts as RecoveredList, RecoveredDraftView } from '@shared/models'
import { ipcErrorText } from '@shared/errors'
import { Button } from '@/components/form'
import { usePlatform } from '@/platform/Platform'
import { adoptSavedDraft, isEmptyDraft, useDraftsStore } from '@/stores/drafts'
import { promptChoice } from '@/stores/prompt'

/**
 * Drafts This Mac's move had no lane or folder for. Restore fills This Mac's
 * home composer (refused while it holds a draft); Discard asks first. Shown
 * only where this device keeps prefs of its own, and only while any remain.
 */
function RecoveredDraftList() {
  const [list, setList] = useState<RecoveredList | null>(null)
  const [message, setMessage] = useState<string | null>(null)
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
    const homeKey = list?.homeKey
    if (!homeKey) return
    if (!isEmptyDraft(useDraftsStore.getState().get(homeKey))) {
      setMessage('Clear the composer first, then restore this draft.')
      return
    }
    await act(draft, 'restore')
  }
  const discard = async (draft: RecoveredDraftView) => {
    const choice = await promptChoice({
      title: 'Discard this recovered draft?',
      message: `“${draft.firstLine || 'Untitled draft'}” from ${draft.folder} is deleted, with its images.`,
      choices: [{ value: 'discard', label: 'Discard draft', primary: true }],
    })
    if (choice === 'discard') await act(draft, 'discard')
  }
  const act = async (draft: RecoveredDraftView, action: 'restore' | 'discard') => {
    try {
      const result = await window.phosphor.invoke('app:recoveredDraftAction', {
        id: draft.id,
        action,
      })
      if (result.ok && result.key && result.draft) await adoptSavedDraft(result.key, result.draft)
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
        it.
      </p>
      {message && <p role="alert">{message}</p>}
      <ul className="space-y-1">
        {list.drafts.map((draft) => (
          <RecoveredDraftRow
            key={draft.id}
            draft={draft}
            canRestore={!!list.homeKey}
            onRestore={() => void restore(draft)}
            onDiscard={() => void discard(draft)}
          />
        ))}
      </ul>
    </section>
  )
}

function RecoveredDraftRow(props: {
  draft: RecoveredDraftView
  canRestore: boolean
  onRestore: () => void
  onDiscard: () => void
}) {
  return (
    <li className="flex items-center gap-3">
      <span className="text-text-secondary shrink-0">{props.draft.folder}</span>
      <span className="min-w-0 flex-1 truncate">{props.draft.firstLine || 'Untitled draft'}</span>
      <Button size="xs" disabled={!props.canRestore} onClick={props.onRestore}>
        Restore
      </Button>
      <Button size="xs" onClick={props.onDiscard}>
        Discard
      </Button>
    </li>
  )
}

export function RecoveredDrafts() {
  const platform = usePlatform()
  if (!platform.recoveredDrafts) return null
  return <RecoveredDraftList />
}
