import { usePlatform } from '@/platform/Platform'
import { useMemo, type ReactNode } from 'react'
import clsx from 'clsx'
import { AttachButton } from '@/components/ComposerButtons'
import { DictateButton } from '@/features/voice/DictateButton'
import type { PendingAttachment } from '../attachments'
import { ComposerField, type ComposerFieldProps } from './ComposerField'
import { AttachmentChips, DropOverlay } from './AttachmentChips'
import { useAttachments } from './useAttachments'
import { FileMentionMenu } from './FileMentionMenu'
import { CommandMenu } from './CommandMenu'
import type { useSlashMenu } from './useSlashMenu'
import { SwarmControl, SwarmSwitch, swarmLook, useSwarm } from './SwarmSwitch'
import { useFileMentions, workspaceFileSource, type FileMentionSource } from './useFileMentions'

interface ComposerInputProps extends Omit<ComposerFieldProps, 'onPasteFiles'> {
  remoteAttachments?: boolean
  workspacePath?: string
  /** Where `@` reads files. Defaults to the workspace's own; null offers none. */
  fileSource?: FileMentionSource | null
  attachments: PendingAttachment[]
  onAttachmentsChange: (attachments: PendingAttachment[]) => void
  onWarning: (message: string) => void
  /** A live lane's switch, a new lane's choice, or null where no lane can carry it. */
  swarm: { sessionId: string } | { enabled: boolean; onChange: (enabled: boolean) => void } | null
  slash: ReturnType<typeof useSlashMenu>
  commandStatus?: 'idle' | 'loading' | 'ready' | 'error'
  commandError?: string
  modelPicker: ReactNode
  /**
   * The phone's options button, after Attach. Its sheet holds the model, Swarm and the
   * readouts, so the row shows no Swarm switch of its own; the card still shows Swarm's state.
   */
  options?: ReactNode
  actions: ReactNode
  scopeStatus?: ReactNode
  children?: ReactNode
}

/**
 * The input card for both new and existing lanes. Only lifecycle controls are
 * slots.
 *
 * Its root is `relative` because that is the anchor for the `/` and `@` popups:
 * both are `absolute bottom-full` with no anchor of their own, so they open over
 * the nearest positioned ancestor. The chat composer happened to sit in one and
 * the Host home in none, which sent that home's command menu to the top of the
 * window, over the title bar. The popups belong to the input, so the input
 * carries the anchor instead of borrowing one from whatever screen mounts it.
 */
export function ComposerInput({
  workspacePath,
  remoteAttachments = false,
  fileSource,
  attachments: images,
  onAttachmentsChange,
  onWarning,
  swarm,
  slash,
  commandStatus,
  commandError,
  modelPicker,
  options,
  actions,
  scopeStatus,
  children,
  ...field
}: ComposerInputProps): React.JSX.Element {
  const platform = usePlatform()
  const canAttach = (!!workspacePath && !workspacePath.startsWith('host:')) || remoteAttachments
  const attachments = useAttachments({
    remote: remoteAttachments,
    attachments: images,
    onChange: onAttachmentsChange,
    onReject: onWarning,
  })
  const live = swarm && 'sessionId' in swarm ? swarm : null
  const draft = swarm && 'enabled' in swarm ? swarm : null
  const liveSwarm = useSwarm(live?.sessionId ?? '')
  const enabled = (live ? liveSwarm : draft)?.enabled ?? false
  const workspaceFiles = useMemo(
    () => (workspacePath ? workspaceFileSource(workspacePath) : null),
    [workspacePath],
  )
  const mention = useFileMentions({
    source: fileSource === undefined ? workspaceFiles : fileSource,
    value: field.value,
    onChange: field.onChange,
    textareaRef: field.textareaRef,
  })
  const change = (value: string, caret: number): void => {
    field.onChange(value, caret)
    slash.sync(value)
    mention.track(value, caret)
  }
  const keyDown: ComposerFieldProps['onKeyDown'] = (event) => {
    if (slash.handleKeyDown(event)) return true
    if (!slash.visible && mention.handleKeyDown(event)) return true
    return field.onKeyDown?.(event) ?? false
  }
  return (
    <div className="relative">
      {slash.visible && (
        <CommandMenu
          query={slash.query ?? ''}
          entries={slash.matches}
          status={commandStatus}
          errorMessage={commandError}
          activeIndex={slash.activeIndex}
          onHover={slash.setActiveIndex}
          onPick={slash.pick}
          onClose={slash.close}
        />
      )}
      {!slash.visible && mention.open && (
        <FileMentionMenu
          files={mention.files}
          lanes={mention.lanes}
          activeIndex={mention.activeIndex}
          onHover={mention.setActiveIndex}
          onPick={mention.pick}
          onClose={mention.close}
        />
      )}
      <div
        data-swarm-enabled={enabled}
        onDragOver={canAttach ? attachments.handleDragOver : undefined}
        onDragLeave={attachments.handleDragLeave}
        onDrop={canAttach ? attachments.handleDrop : undefined}
        className={clsx(
          'bg-surface relative rounded-composer border shadow-sm transition-colors',
          attachments.dragging
            ? 'border-accent ring-accent/25 ring-2'
            : live && swarmLook(liveSwarm) === 'pending'
              ? 'border-accent/60 border-dashed'
              : enabled
                ? 'border-accent ring-accent/10 ring-1'
                : 'border-border hover:border-border-focus focus-within:border-border-focus',
        )}
      >
        <DropOverlay visible={attachments.dragging} />
        <AttachmentChips
          attachments={images}
          onRemove={attachments.remove}
          onEdit={attachments.edit}
        />
        <ComposerField
          {...field}
          onChange={change}
          onKeyDown={keyDown}
          onPasteFiles={canAttach ? attachments.addFiles : () => undefined}
          autocomplete={
            field.autocomplete !== false &&
            !slash.visible &&
            !mention.open &&
            !field.value.startsWith('!')
          }
        />
        {children}
        {/* One row while it fits: the model name truncates first. Only when the
            right group's floor (see .composer-toolbar-end) does not fit does it
            drop to its own line, whole, so no control is ever crushed. */}
        <div
          className="composer-toolbar flex flex-wrap items-center gap-x-2 gap-y-1 px-2.5 pb-2"
          data-testid="composer-toolbar"
        >
          <div className="flex shrink-0 items-center gap-0.5">
            {canAttach && <AttachButton onFiles={attachments.addFiles} />}
            {platform.localVoice && (
              <DictateButton textareaRef={field.textareaRef} onChange={change} />
            )}
            {options ?? (swarm && <SwarmSlot swarm={swarm} enabled={enabled} />)}
            {scopeStatus}
          </div>
          <div className="composer-toolbar-end flex items-center justify-end gap-1.5">
            {modelPicker}
            {actions}
          </div>
        </div>
      </div>
    </div>
  )
}

/** The row's Swarm control: a live lane's switch, or a new lane's choice. */
function SwarmSlot({
  swarm,
  enabled,
}: {
  swarm: NonNullable<ComposerInputProps['swarm']>
  enabled: boolean
}): React.JSX.Element {
  return 'sessionId' in swarm ? (
    <SwarmSwitch sessionId={swarm.sessionId} />
  ) : (
    <SwarmControl
      state={{ version: 1, available: true, enabled, requested: enabled }}
      hint="Authorize delegation for this new lane. Requires pi-subagents; checked before the first prompt. Nothing launches until you send."
      onToggle={() => swarm.onChange(!enabled)}
    />
  )
}
