import type { ReviewAnswer, ReviewSheet, ReviewUi } from './session'

export interface OpenReviewSheet {
  readonly sheet: ReviewSheet
  /** The first answer wins; later taps on a closed sheet do nothing. */
  answer(answer: ReviewAnswer): void
}

/**
 * The one review sheet `ReviewModal` shows. A new ask or `dismiss` closes the open sheet as a
 * cancel, so a stopped review never leaves an answerable sheet behind.
 */
export function createReviewSheets() {
  let open: OpenReviewSheet | null = null
  const listeners = new Set<() => void>()
  const emit = () => {
    for (const listener of listeners) listener()
  }
  const ui: ReviewUi = {
    ask: (sheet) =>
      new Promise<ReviewAnswer>((resolve) => {
        open?.answer('cancel')
        const entry: OpenReviewSheet = {
          sheet,
          answer(answer) {
            if (open !== entry) return
            open = null
            emit()
            resolve(answer)
          },
        }
        open = entry
        emit()
      }),
    dismiss: () => open?.answer('cancel'),
  }
  return {
    ui,
    current: () => open,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}
export type ReviewSheets = ReturnType<typeof createReviewSheets>
