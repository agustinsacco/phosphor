import { useCallback, useEffect, useMemo, useState, type RefObject } from 'react'
import { WorkspaceChip } from '@/features/workspaces/WorkspaceChip'
import { BranchControl } from '@/features/worktrees/BranchControl'
import { ContextSourcesMenu } from '@/features/chat/composer/ContextSourcesMenu'
import { workspaceFileSource } from '@/features/chat/composer/useFileMentions'
import type { PendingAttachment } from '@/features/chat/attachments'
import { homeDraftKey, useDraftsStore, type Draft } from '@/stores/drafts'
import { useStartingChatStore } from '@/stores/startingChat'
import { useWorktreesStore } from '@/stores/worktrees'
import { workspaceCommandSource } from '@/stores/piCommands'
import { useLocalReadOnlyLine } from '@/stores/localReadOnly'
import { HomeModelPicker } from './HomeModelPicker'
import { useStartCommands } from './useStartCommands'
import { IsolateToggle } from './IsolateToggle'
import { submitLocalHome } from './submitLocalHome'
import { takeStartAccount } from './startAccounts'
import type { StartTarget } from './StartComposer'

const EMPTY_ATTACHMENTS: PendingAttachment[] = []

/** This Mac as a start target: its workspace draft, slash probe and immediate starting screen. */
export function useLocalStart(
  workspacePath: string,
  textareaRef: RefObject<HTMLTextAreaElement | null>,
): StartTarget {
  const draftKey = homeDraftKey(workspacePath)
  const draft = useDraftsStore((s) => s.drafts[draftKey])
  const text = draft?.text ?? ''
  const images = draft?.attachments ?? EMPTY_ATTACHMENTS
  const swarm = draft?.swarm ?? false
  const setText = useCallback(
    (next: string) => useDraftsStore.getState().setText(draftKey, next),
    [draftKey],
  )
  const [warning, setWarning] = useState<string | null>(null)
  const isRepo = useLocalRepo(workspacePath, textareaRef)
  const isolate = useWorktreesStore((s) => s.preferWorktree)
  const starting = useStartingChatStore((s) => s.starting !== null)
  const readOnlyLine = useLocalReadOnlyLine()
  const readOnly = readOnlyLine !== null
  const commands = useStartCommands(
    useMemo(() => workspaceCommandSource(workspacePath), [workspacePath]),
    setText,
    textareaRef,
  )
  const files = useMemo(() => workspaceFileSource(workspacePath), [workspacePath])
  useFailedStartRestore(workspacePath, setWarning, textareaRef)
  const patch = (next: Partial<Draft>) => useDraftsStore.getState().patch(draftKey, next)
  return {
    text,
    setText,
    attachments: images,
    setAttachments: (next) => useDraftsStore.getState().setAttachments(draftKey, next),
    workspacePath,
    remoteAttachments: false,
    files,
    ...commands,
    swarm: { enabled: swarm, onChange: (enabled) => patch({ swarm: enabled }) },
    modelPicker: (
      <HomeModelPicker
        draftKey={draftKey}
        override={draft?.model}
        onPick={(model) => patch({ model })}
      />
    ),
    targets: (
      <>
        <WorkspaceChip workspacePath={workspacePath} />
        {isRepo && <BranchControl workspacePath={workspacePath} />}
        {isRepo && (
          <IsolateToggle checked={isolate} disabled={starting} workspacePath={workspacePath} />
        )}
      </>
    ),
    contextSources: <ContextSourcesMenu workspacePath={workspacePath} />,
    busy: starting,
    canSubmit: !readOnly && (!!text.trim() || images.length > 0),
    submit: async () => {
      if (readOnly || (!text.trim() && !images.length) || useStartingChatStore.getState().starting)
        return
      setWarning(null)
      const account = takeStartAccount(draftKey)
      // Only a chosen account is passed: the start's arguments are otherwise unchanged.
      await submitLocalHome(
        workspacePath,
        text.trim(),
        images,
        swarm,
        ...(account ? [account] : []),
      )
    },
    locked: readOnly,
    waiting: null,
    status: readOnlyLine,
    warning,
    setWarning,
  }
}

/** A start that failed after Home unmounted comes back into this workspace's draft. */
function useFailedStartRestore(
  workspacePath: string,
  setWarning: (warning: string | null) => void,
  textareaRef: RefObject<HTMLTextAreaElement | null>,
): void {
  const failedDraft = useStartingChatStore((s) => s.draft)
  useEffect(() => {
    if (!failedDraft || failedDraft.workspacePath !== workspacePath) return
    useDraftsStore.getState().patch(homeDraftKey(workspacePath), {
      text: failedDraft.text,
      attachments: failedDraft.attachments,
      swarm: failedDraft.swarm,
      workspacePath,
    })
    setWarning(failedDraft.message)
    useStartingChatStore.getState().clearDraft()
    textareaRef.current?.focus()
  }, [failedDraft, workspacePath, setWarning, textareaRef])
}

function useLocalRepo(
  workspacePath: string,
  textareaRef: RefObject<HTMLTextAreaElement | null>,
): boolean {
  const [isRepo, setIsRepo] = useState(false)
  useEffect(() => {
    let current = true
    void window.phosphor
      .invoke('git:info', workspacePath)
      .then((info) => {
        if (current) setIsRepo(info.isRepo)
      })
      .catch(() => {
        if (current) setIsRepo(false)
      })
    textareaRef.current?.focus()
    return () => {
      current = false
    }
  }, [workspacePath, textareaRef])
  return isRepo
}
