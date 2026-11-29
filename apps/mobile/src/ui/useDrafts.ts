import { useRef, useState } from 'react'
import type { Attachment } from './model'
import { failure } from './actions'

type Draft = { text: string; attachments: readonly Attachment[]; busy: boolean; error: string }
const empty: Draft = { text: '', attachments: [], busy: false, error: '' }
/** In-memory, owner-scoped. Late receipts only clear the text/files actually submitted. */
export function useDrafts() {
  const [drafts, setDrafts] = useState(new Map<string, Draft>())
  const inFlight = useRef(new Set<string>())
  function update(key: string, fn: (d: Draft) => Draft) {
    setDrafts((previous) => {
      const next = new Map(previous),
        d = fn(next.get(key) ?? empty)
      if (!d.text && !d.attachments.length && !d.busy && !d.error) next.delete(key)
      else next.set(key, d)
      return next
    })
  }
  function at(key: string) {
    const draft = drafts.get(key) ?? empty
    async function run(work: () => Promise<void>) {
      if (inFlight.current.has(key)) return
      inFlight.current.add(key)
      update(key, (d) => ({ ...d, busy: true, error: '' }))
      try {
        await work()
      } catch (e) {
        update(key, (d) => ({ ...d, error: `${failure(e)} Your draft is still here.` }))
      } finally {
        inFlight.current.delete(key)
        update(key, (d) => ({ ...d, busy: false }))
      }
    }
    return {
      ...draft,
      change: (text: string) => update(key, (d) => ({ ...d, text, error: '' })),
      remove: (id: string) =>
        update(key, (d) => ({ ...d, attachments: d.attachments.filter((f) => f.id !== id) })),
      attach: (pick: () => Promise<Attachment | null>) =>
        run(async () => {
          const f = await pick()
          if (f)
            update(key, (d) =>
              d.attachments.some((a) => a.id === f.id)
                ? d
                : { ...d, attachments: [...d.attachments, f] },
            )
        }),
      submit: (action: (text: string, attachments?: readonly Attachment[]) => Promise<void>) =>
        run(async () => {
          const text = draft.text.trim()
          if (!text && !draft.attachments.length) return
          await action(text, draft.attachments.length ? draft.attachments : undefined)
          update(key, (d) => ({
            ...empty,
            text: d.text === draft.text ? '' : d.text,
            attachments: d.attachments.filter((a) => !draft.attachments.includes(a)),
          }))
        }),
    }
  }
  return at
}
export type ComposerDraft = ReturnType<ReturnType<typeof useDrafts>>
