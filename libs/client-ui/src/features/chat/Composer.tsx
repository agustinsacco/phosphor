import { useComposerSlash } from './useComposerSlash'
import { COMPACTING_DRAFT, sendComposerPrompt } from './sendComposerPrompt'
import { laneBusyNow, useLaneBusy } from './laneBusy'
import { offersLaneEditing } from './hostLaneEditing'
import { useRemoteLanesStore, canControlSession, useSessionHostLane } from '@/stores/remoteLanes'
import { machineCaps } from '@/stores/machineCaps'
import { HostWaitNote, useRemoteLock } from '@/features/machines/HostWaitNote'
import { BusyPromptButtons } from './composer/BusyPromptButtons'
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useChatStore } from '@/stores/chat'
import { ModelPicker } from './composer/ModelPicker'
import { ContextReadout } from './composer/ContextReadout'
import { ContinueButton } from './composer/ContinueButton'
import { ContextSourcesMenu } from './composer/ContextSourcesMenu'
import { namedProvider } from './composer/ModelChip'
import { submitBehavior } from './composer/submitBehavior'
import { promptHistory, recallNext, recallPrevious } from './promptHistory'
import { useSessionBooting } from './BootingIndicator'
import { ComposerStrips } from './ComposerStrips'
import { ComposerStatus } from './ComposerStatus'
import { ComposerOptions } from './composer/ComposerOptions'
import { Spinner } from '@/components/icons'
import { StopIconButton, SubmitIconButton } from '@/components/ComposerButtons'
import { useChatUiStore } from './uiState'
import { WidgetSlot } from '@/features/extension-ui/ExtensionUiHosts'
import { stopRun } from './composer/queueActions'
import { formatShortcut } from '@/lib/shortcuts'
import { softKeyboard } from '@/lib/softKeyboard'
import { fromImageContents, type PendingAttachment } from './attachments'
import { ComposerInput } from './composer/ComposerInput'
import { composerDraftKey, useDraftsStore } from '@/stores/drafts'
import { useSessionsStore } from '@/stores/sessions'
import { ipcErrorText } from '@shared/errors'
import { runShellCommand } from './composer/runShellCommand'
import { usePlatform } from '@/platform/Platform'
import {
  sessionTransitionPending,
  useSessionTransition,
} from '@/features/sessions/sessionTransition'
import { SessionTransitionBanner } from '@/features/sessions/SessionTransitionBanner'

/** Where the secondary controls live: strips around the box, or the phone's options sheet. */
export type ComposerChrome = 'strips' | 'sheet'

export function Composer({
  sessionId,
  workspacePath,
  chrome = 'strips',
}: {
  sessionId: string
  workspacePath: string
  chrome?: ComposerChrome
}): React.JSX.Element {
  const sheet = chrome === 'sheet'
  // Key drafts by the lane so a switch does not discard them.
  const entry = useSessionsStore((s) => s.live[sessionId])
  const remote = entry?.target?.kind === 'remote'
  const host = useRemoteLanesStore((s) =>
    entry?.target?.kind === 'remote' ? s.hosts[entry.target.hostId] : undefined,
  )
  const lock = useRemoteLock(sessionId)
  const transition = useSessionTransition((s) => s.bySession[sessionId])
  const resuming = useChatStore((s) => s.sessions[sessionId]?.resuming)
  const restoring = !!transition || !!resuming
  const remoteAttachments =
    remote &&
    machineCaps(host).can('workspaces.write', 'sessions.control') &&
    canControlSession(sessionId)
  const draftKey = composerDraftKey(entry, sessionId)
  const draft = useDraftsStore((s) => s.drafts[draftKey])
  const text = draft?.text ?? ''
  const images = draft?.attachments ?? EMPTY_ATTACHMENTS
  const setText = useCallback(
    (next: string) => useDraftsStore.getState().setText(draftKey, next),
    [draftKey],
  )
  const setImages = useCallback(
    (next: PendingAttachment[]) => useDraftsStore.getState().setAttachments(draftKey, next),
    [draftKey],
  )
  const [attachWarning, setAttachWarning] = useState<string | null>(null)

  // The file path arrives asynchronously (see `bootstrapSession`), so a draft
  // typed in the first moments is filed under the phosphorId. Move it rather than
  // stranding it under a key nothing will read again.
  const previousKey = useRef(draftKey)
  useEffect(() => {
    if (previousKey.current !== draftKey) {
      useDraftsStore.getState().rekey(previousKey.current, draftKey)
      previousKey.current = draftKey
    }
  }, [draftKey])
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  /** ↑/↓ prompt recall: offset from the newest prompt, null = live draft. */
  const [historyIndex, setHistoryIndex] = useState<number | null>(null)
  const draftRef = useRef('')
  /** Timestamp of the last bare Escape, for Claude Code's Esc-Esc rewind. */
  const lastEscapeRef = useRef(0)
  const isStreaming = useChatStore((s) => s.sessions[sessionId]?.isStreaming ?? false)
  const busy = useLaneBusy(sessionId)
  const shell = usePlatform().terminal
  const booting = useSessionBooting(sessionId)
  const starting = useSessionHostLane(sessionId)?.lane?.activity === 'stopped' && booting
  const isCompacting = useChatStore((s) => s.sessions[sessionId]?.isCompacting ?? false)
  // Named in the status strip only when pi does not ship the provider: the
  // chip shows the model name alone, and two providers can offer one name.
  const provider = namedProvider(useChatStore((s) => s.sessions[sessionId]?.meta?.model?.provider))
  const piCommands = useChatStore((s) => s.sessions[sessionId]?.commands) ?? []

  // Prefill from a rewind (edit-and-resend) or extension set_editor_text.
  // Attachments are REPLACED, not appended: the prefill restores one specific
  // message, so anything already staged belongs to a draft the rewind just
  // discarded.
  const prefill = useChatUiStore((s) => s.prefill[sessionId])
  useEffect(() => {
    if (prefill === undefined) return
    const restored = useChatUiStore.getState().consumePrefill(sessionId)
    if (restored === undefined) return
    setText(restored.text)
    if (restored.images?.length) setImages(fromImageContents(restored.images))
    textareaRef.current?.focus()
  }, [prefill, sessionId, setText, setImages])

  const slash = useComposerSlash(sessionId, piCommands, setText, () => textareaRef.current?.focus())

  const { close: closeSlash } = slash
  const send = useCallback(
    async (behavior?: 'steer' | 'followUp') => {
      if (
        useChatStore.getState().sessions[sessionId]?.isCompacting ||
        !canControlSession(sessionId) ||
        sessionTransitionPending(sessionId)
      )
        return
      const message = text.trim()
      if (!message && images.length === 0) return

      // `!command` / `!!command` → RPC bash execution.
      if (message.startsWith('!') && !busy && !laneBusyNow(sessionId)) {
        if (!shell) return setAttachWarning('Shell commands are not available here.')
        const exclude = message.startsWith('!!')
        const shellCommand = message.slice(exclude ? 2 : 1).trim()
        if (!shellCommand) return
        useDraftsStore.getState().clear(draftKey)
        await runShellCommand(sessionId, shellCommand, exclude)
        return
      }

      setAttachWarning(null)
      closeSlash()
      setHistoryIndex(null)
      await sendComposerPrompt({
        sessionId,
        draftKey,
        restoreDraftKey: () =>
          composerDraftKey(useSessionsStore.getState().live[sessionId], sessionId),
        remote,
        remoteAttachments,
        busyBehavior: behavior,
      })
    },
    [sessionId, text, images, draftKey, remote, remoteAttachments, busy, shell, closeSlash],
  )

  const abort = useCallback(async () => {
    const chat = useChatStore.getState()
    try {
      // An abort before pi ever started the run gets no agent event back, so
      // clear the booting state here or the strip waits forever.
      chat.clearPromptSent(sessionId)
      // Escape semantics: queued messages come back into the composer.
      await stopRun(sessionId, (queuedText) => {
        const current = useDraftsStore.getState().get(draftKey).text
        setText(current ? current + '\n' + queuedText : queuedText)
        textareaRef.current?.focus()
      })
    } catch (error) {
      chat.setError(sessionId, ipcErrorText(error))
    }
  }, [sessionId, draftKey, setText])

  /** Popup navigation is shared; session history is handled here. */
  const handleKeyDownFirst = (event: React.KeyboardEvent<HTMLTextAreaElement>): boolean => {
    // ↑/↓ recall earlier prompts (Claude Code's REPL history). Browsing starts
    // only from an empty composer and ends at the first keystroke (see the
    // textarea's onChange), so the arrows go back to moving the caret the
    // moment there is text of your own to move through.
    const plainArrow = !event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey
    const browsing = historyIndex !== null
    if (plainArrow && event.key === 'ArrowUp' && (browsing || text === '')) {
      const recalled = recallPrevious(
        promptHistory(useChatStore.getState().sessions[sessionId]?.items ?? []),
        historyIndex,
      )
      if (!recalled) return false
      event.preventDefault()
      if (!browsing) draftRef.current = text
      setHistoryIndex(recalled.index)
      setText(recalled.text)
      return true
    }
    if (plainArrow && event.key === 'ArrowDown' && browsing) {
      const recalled = recallNext(
        promptHistory(useChatStore.getState().sessions[sessionId]?.items ?? []),
        historyIndex,
        draftRef.current,
      )
      if (!recalled) return false
      event.preventDefault()
      setHistoryIndex(recalled.index)
      setText(recalled.text)
      return true
    }

    return false
  }

  /** Runs for keys neither the popups nor the field's keymap claimed. */
  const handleKeyDownLast = (event: React.KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key !== 'Escape') return
    if (isStreaming) {
      event.preventDefault()
      lastEscapeRef.current = 0
      void abort()
      return
    }
    // Esc Esc → rewind; leave the first press alone.
    const now = Date.now()
    if ((!remote || offersLaneEditing(host)) && now - lastEscapeRef.current < DOUBLE_ESCAPE_MS) {
      event.preventDefault()
      lastEscapeRef.current = 0
      useChatUiStore.getState().openForkPicker(sessionId)
      return
    }
    lastEscapeRef.current = now
  }

  /*
   * Everything that does not read the draft is built once per session, so a
   * keystroke re-renders the field and not every strip around it. React bails
   * out of an element it has seen before, and these subscribe to the chat
   * store themselves; while a turn streams, re-rendering them on every key
   * competed with the transcript for the same frames.
   */
  const modelPicker = useMemo(() => <ModelPicker sessionId={sessionId} />, [sessionId])
  const swarmTarget = useMemo(() => ({ sessionId }), [sessionId])
  const continueButton = useMemo(() => <ContinueButton sessionId={sessionId} />, [sessionId])
  const options = useMemo(
    () =>
      sheet ? <ComposerOptions sessionId={sessionId} workspacePath={workspacePath} /> : undefined,
    [sheet, sessionId, workspacePath],
  )
  const readouts = useMemo(
    () => (
      <>
        <ContextReadout sessionId={sessionId} />
        <ContextSourcesMenu workspacePath={workspacePath} sessionId={sessionId} />
      </>
    ),
    [sessionId, workspacePath],
  )

  // A soft keyboard has no Alt or Esc and its Return adds a line; Esc stops only a running turn.
  const placeholder = isCompacting
    ? COMPACTING_DRAFT
    : starting
      ? 'Starting lane…'
      : !busy
        ? 'Describe a task…'
        : softKeyboard()
          ? 'Steer or queue a follow-up…'
          : `Steer with Enter · queue follow-up with ${formatShortcut('alt', 'Enter')}${isStreaming ? ' · Esc to stop' : ''}`

  return (
    <div className="composer shrink-0 px-3 pb-4 pt-1 sm:px-5">
      <ComposerStrips sessionId={sessionId} chrome={chrome} />

      <HostWaitNote sessionId={sessionId} className="mx-auto mb-1.5 max-w-3xl" />
      <SessionTransitionBanner sessionId={sessionId} />
      <fieldset
        {...lock}
        disabled={lock.disabled || restoring || starting}
        className="relative mx-auto min-w-0 max-w-3xl"
      >
        <ComposerInput
          workspacePath={workspacePath}
          remoteAttachments={remoteAttachments}
          value={text}
          textareaRef={textareaRef}
          onChange={(value) => {
            setText(value)
            setHistoryIndex(null)
          }}
          onSubmit={(event) => void send(submitBehavior(event))}
          onKeyDown={handleKeyDownFirst}
          onKeyDownFallthrough={handleKeyDownLast}
          autocomplete={historyIndex === null}
          placeholder={placeholder}
          attachments={images}
          onAttachmentsChange={setImages}
          onWarning={setAttachWarning}
          slash={slash}
          swarm={swarmTarget}
          options={options}
          scopeStatus={
            isCompacting && (
              <span className="text-text-secondary flex items-center gap-1.5 px-1 text-base">
                <Spinner /> compacting…
              </span>
            )
          }
          modelPicker={sheet ? null : modelPicker}
          actions={
            <div className="flex shrink-0 items-center gap-0.5">
              {booting && !isStreaming && <Spinner />}
              {!sheet && continueButton}
              {!sheet && (
                <span
                  className="composer-divider bg-border mx-0.5 h-4 w-px shrink-0"
                  aria-hidden="true"
                />
              )}
              {isStreaming ? (
                <StopIconButton onClick={() => void abort()} round={sheet} />
              ) : (
                <SubmitIconButton
                  disabled={
                    isCompacting ||
                    (!text.trim() && !images.length) ||
                    !canControlSession(sessionId)
                  }
                  onClick={() => void send()}
                  label="Send message"
                  round={sheet}
                />
              )}
            </div>
          }
        >
          {busy && !isCompacting && (text.trim() !== '' || images.length > 0) && (
            <BusyPromptButtons
              onSend={(behavior) => {
                void send(behavior)
                textareaRef.current?.focus()
              }}
            />
          )}
        </ComposerInput>

        {attachWarning && (
          <div className="text-warning px-2 pt-1.5 text-base" role="alert">
            {attachWarning}
          </div>
        )}
        <ComposerStatus
          readouts={sheet ? null : readouts}
          provider={provider}
          text={text}
          busy={busy}
          shell={shell}
          remote={remote}
        />
        <BelowEditorWidgets sessionId={sessionId} />
      </fieldset>
    </div>
  )
}

const BelowEditorWidgets = memo(function BelowEditorWidgets({
  sessionId,
}: {
  sessionId: string
}): React.JSX.Element {
  return <WidgetSlot sessionId={sessionId} placement="belowEditor" />
})

/** Two Escapes inside this window count as the rewind chord, not two aborts. */
const DOUBLE_ESCAPE_MS = 600

/** Stable empty list: a fresh `[]` per render would remount the chip row. */
const EMPTY_ATTACHMENTS: PendingAttachment[] = []
