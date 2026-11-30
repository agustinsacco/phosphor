import { useState } from 'react'
import { ActionSheet, ActionSheetItem } from '../ActionSheet'
import { CheckIcon } from '../icons'
import { TooltipButton } from '../Tooltip'

export type TableCopyFormat = 'markdown' | 'csv'

function CopyGlyph(): React.JSX.Element {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="9" y="9" width="11" height="11" rx="2" />
      <path d="M5 15V6a2 2 0 0 1 2-2h8" />
    </svg>
  )
}

/**
 * A phone's table copy: hover never happens on touch, so one always-visible button on
 * the table's corner opens a sheet with the two formats the desktop toolbar offers.
 */
export function TableCopyMenu({
  onCopy,
}: {
  onCopy: (format: TableCopyFormat) => Promise<void>
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  const copy = (format: TableCopyFormat): void => {
    setOpen(false)
    void onCopy(format).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1400)
    })
  }
  return (
    <>
      <TooltipButton
        data-find-skip
        aria-label={copied ? 'Table copied' : 'Copy table'}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        className="md-table-copy hit-slop border-border bg-surface text-text-secondary absolute -top-4 right-1 z-10 flex size-8 items-center justify-center rounded-md border shadow-sm"
      >
        {copied ? <CheckIcon size={13} /> : <CopyGlyph />}
      </TooltipButton>
      {open && (
        <ActionSheet label="Copy table" onClose={() => setOpen(false)}>
          <ActionSheetItem onClick={() => copy('markdown')}>Copy as Markdown</ActionSheetItem>
          <ActionSheetItem onClick={() => copy('csv')}>Copy as CSV</ActionSheetItem>
        </ActionSheet>
      )}
    </>
  )
}
