import { TooltipButton } from '@/components/Tooltip'

import { useCompactPresentation } from '@/platform/Platform'
import { CompactNamedDialog } from '@/components/CompactNamedDialog'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import clsx from 'clsx'
import { useExtensionUiStore, type PendingDialog } from '@/stores/extensionUi'
import { ignoreShortcut } from '@/lib/shortcutContext'
import { ModalPanel, useEscapeKey } from '@/components/Modal'
import { Button, TextInput } from '@/components/form'
import { stripAnsi } from '@shared/ansi'

export function DialogSheet({ dialog }: { dialog: PendingDialog }): React.JSX.Element {
  const compact = useCompactPresentation()
  const { request } = dialog
  const title = stripAnsi(request.title)
  const [value, setValue] = useState(request.method === 'editor' ? (request.prefill ?? '') : '')
  const [selectedIndex, setSelectedIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  const resolve = (response: DialogResponse): void =>
    useExtensionUiStore.getState().resolveDialog(dialog, response)

  useEffect(() => {
    setTimeout(() => {
      inputRef.current?.focus()
      textareaRef.current?.focus()
    }, 30)
  }, [])

  useEscapeKey(() => resolve({ cancelled: true }))
  useDialogKeys({ request, compact, selectedIndex, setSelectedIndex, resolve })
  const submit = () =>
    resolve({ value: request.method === 'select' ? request.options[selectedIndex] : value })

  const panel = (
    <ModalPanel
      width={480}
      // An extension title is arbitrary text — pi's TUI wraps it, so gates
      // put whole paragraphs there. Cap and scroll rather than letting the
      // panel grow past the top and bottom of the window.
      title={
        <span className="block max-h-40 overflow-y-auto whitespace-pre-wrap break-words">
          {title}
        </span>
      }
      subtitle="Requested by a pi extension"
      footer={
        <DialogFooter
          method={request.method}
          compact={compact}
          cancel={() => resolve({ cancelled: true })}
          confirm={(confirmed) => resolve({ confirmed })}
          submit={submit}
        />
      }
    >
      {request.method === 'select' && (
        <DialogOptions
          options={request.options}
          selectedIndex={selectedIndex}
          select={setSelectedIndex}
          choose={(value) => resolve({ value })}
        />
      )}

      {request.method === 'confirm' && (
        <div className="max-h-[45vh] overflow-y-auto whitespace-pre-wrap break-words px-4 py-3 text-lg">
          {stripAnsi(request.message)}
        </div>
      )}

      <DialogField
        {...{ request, inputRef, textareaRef, title, compact, value, setValue, resolve }}
      />
    </ModalPanel>
  )
  return createPortal(
    compact ? (
      <CompactNamedDialog label={title || 'Extension request'}>{panel}</CompactNamedDialog>
    ) : (
      <div
        data-shortcut-overlay="extension"
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm"
      >
        {panel}
      </div>
    ),
    document.body,
  )
}

function DialogFooter({
  method,
  compact,
  cancel,
  confirm,
  submit,
}: {
  method: PendingDialog['request']['method']
  compact: boolean
  cancel(): void
  confirm(approved: boolean): void
  submit(): void
}) {
  return (
    <>
      <Button
        onClick={cancel}
        aria-label={
          compact && method === 'confirm'
            ? 'Not now (dismiss without approving or denying)'
            : undefined
        }
      >
        {compact && method === 'confirm' ? 'Not now' : 'Cancel'}
      </Button>
      {method === 'confirm' ? (
        <>
          <Button onClick={() => confirm(false)}>{compact ? 'Deny' : 'No'}</Button>
          <Button variant="primary" onClick={() => confirm(true)}>
            {compact ? 'Approve' : 'Yes'}
          </Button>
        </>
      ) : (
        <Button variant="primary" onClick={submit}>
          {method === 'select' ? 'Choose' : 'Submit'}
        </Button>
      )}
    </>
  )
}
type DialogResponse = { value?: string; confirmed?: boolean; cancelled?: boolean }

function useDialogKeys({
  request,
  compact,
  selectedIndex,
  setSelectedIndex,
  resolve,
}: {
  request: PendingDialog['request']
  compact: boolean
  selectedIndex: number
  setSelectedIndex: React.Dispatch<React.SetStateAction<number>>
  resolve(response: DialogResponse): void
}) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (ignoreShortcut(event)) return
      if (request.method === 'select') {
        if (event.key === 'ArrowDown') {
          event.preventDefault()
          setSelectedIndex((i) => (i + 1) % request.options.length)
        } else if (event.key === 'ArrowUp') {
          event.preventDefault()
          setSelectedIndex((i) => (i - 1 + request.options.length) % request.options.length)
        } else if (event.key === 'Enter') {
          event.preventDefault()
          resolve({ value: request.options[selectedIndex] })
        }
      }
      if (!compact && request.method === 'confirm') {
        if (event.key === 'Enter') {
          event.preventDefault()
          resolve({ confirmed: true })
        }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [compact, request, selectedIndex])
}

function DialogOptions({
  options,
  selectedIndex,
  select,
  choose,
}: {
  options: string[]
  selectedIndex: number
  select(index: number): void
  choose(value: string): void
}) {
  return (
    <div className="max-h-72 overflow-y-auto py-1.5">
      {options.map((option, index) => (
        <TooltipButton
          key={option}
          onMouseMove={() => select(index)}
          onClick={() => choose(option)}
          className={clsx(
            'flex w-full items-center whitespace-pre-wrap break-words px-4 py-2 text-left text-lg transition-colors',
            index === selectedIndex && 'bg-bg-secondary',
          )}
        >
          {/* Display-only strip: the response echoes the raw option. */}
          {stripAnsi(option)}
        </TooltipButton>
      ))}
    </div>
  )
}

function DialogField({
  request,
  inputRef,
  textareaRef,
  compact,
  title,
  value,
  setValue,
  resolve,
}: {
  request: PendingDialog['request']
  inputRef: React.RefObject<HTMLInputElement | null>
  textareaRef: React.RefObject<HTMLTextAreaElement | null>
  compact: boolean
  title: string
  value: string
  setValue(value: string): void
  resolve(response: DialogResponse): void
}) {
  if (request.method === 'input')
    return (
      <div className="px-4 py-3">
        <TextInput
          ref={inputRef}
          size="lg"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={(event) => {
            if (!ignoreShortcut(event.nativeEvent) && event.key === 'Enter') resolve({ value })
          }}
          aria-label={compact ? title || 'Extension input' : undefined}
          placeholder={request.placeholder}
          className="w-full"
        />
      </div>
    )
  if (request.method !== 'editor') return null
  return (
    <div className="px-4 py-3">
      <textarea
        ref={textareaRef}
        aria-label={compact ? title || 'Extension editor' : undefined}
        value={value}
        onChange={(event) => setValue(event.target.value)}
        rows={10}
        className="border-border bg-code-bg text-text w-full resize-y rounded-lg border px-3 py-2 font-mono text-base outline-none focus:border-[var(--px-border-strong)]"
      />
    </div>
  )
}
