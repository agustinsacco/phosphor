import { createContext, useContext } from 'react'

/**
 * Where a path link in rendered Markdown opens. Unset, it opens in the Files pane. A view of
 * files that are not in the workspace, such as a skill's own folder, sets this to open them.
 */
export interface MarkdownFileOpener {
  open: (path: string) => void
  /** The link's tooltip. */
  title: string
}

export const MarkdownFileLinks = createContext<MarkdownFileOpener | null>(null)
export const useMarkdownFileLinks = (): MarkdownFileOpener | null => useContext(MarkdownFileLinks)
