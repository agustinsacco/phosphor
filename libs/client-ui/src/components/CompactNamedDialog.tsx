import { useLayoutEffect, useRef } from 'react'

/** A native modal makes the underlay inert and restores focus on close. */
export function CompactNamedDialog({
  label,
  children,
}: {
  label: string
  children: React.ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const node = ref.current
    if (!node || typeof node.showModal !== 'function') return
    const previous = document.activeElement
    node.showModal()
    return () => {
      node.close()
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus()
    }
  }, [])
  return (
    <dialog
      className="compact-extension-dialog"
      ref={ref}
      aria-label={label}
      aria-modal="true"
      data-shortcut-overlay="extension"
      onCancel={(event) => event.preventDefault()}
    >
      {children}
    </dialog>
  )
}
