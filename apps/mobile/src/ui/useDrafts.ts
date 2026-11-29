import { useRef, useState } from 'react'

type Draft = { text: string; busy: boolean; error: string }
const empty: Draft = { text: '', busy: false, error: '' }
/** Keep drafts above navigation. A completion can only clear its own submitted text. */
export function useDrafts() {
  const [drafts, setDrafts] = useState(new Map<string, Draft>())
  const inFlight = useRef(new Set<string>())
  function update(key: string, fn: (d: Draft) => Draft) {
    setDrafts((previous) => {
      const next = new Map(previous)
      const d = fn(next.get(key) ?? empty)
      if (!d.text && !d.busy && !d.error) next.delete(key)
      else next.set(key, d)
      return next
    })
  }
  function at(key: string) {
    const draft = drafts.get(key) ?? empty
    return {
      ...draft,
      change: (text: string) => update(key, (d) => ({ ...d, text, error: '' })),
      async submit(action: (text: string) => Promise<void>) {
        const text = draft.text.trim()
        if (!text || inFlight.current.has(key)) return
        inFlight.current.add(key)
        update(key, (d) => ({ ...d, busy: true, error: '' }))
        try {
          await action(text)
          update(key, (d) => ({ ...empty, text: d.text === draft.text ? '' : d.text }))
        } catch {
          update(key, (d) => ({
            ...d,
            busy: false,
            error: 'Request not accepted. Your draft is still here.',
          }))
        } finally {
          inFlight.current.delete(key)
        }
      },
    }
  }
  return at
}
export type ComposerDraft = ReturnType<ReturnType<typeof useDrafts>>
