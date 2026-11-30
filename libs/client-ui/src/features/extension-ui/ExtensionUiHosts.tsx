import { LaneChangesOverlay } from '@/features/agent-control/LaneAgentChanges'
import { CONFIRM_TITLE_PREFIX } from '@phosphor/shared/ops'
import { AgentDialog } from '@/features/agent-control/AgentConfirmSheet'
import { ToastCard } from '@/features/notifications/ToastCard'
import { RemoteLaneControls } from '@/features/machines/RemoteLaneControls'
import { canControlSession, useRemoteLanesStore } from '@/stores/remoteLanes'
import { TooltipButton } from '@/components/Tooltip'
import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import clsx from 'clsx'
import { useExtensionUiStore } from '@/stores/extensionUi'
import { useNotificationsStore } from '@/stores/notifications'
import { DialogSheet } from './DialogSheet'
import { SUBAGENT_INSPECT_WIDGET_KEY } from '@/features/chat/subagentRuns'
// From its one home, not the chat re-export: the status-wire audit resolves Set literals one hop deep.
import { SUBAGENT_ASYNC_WIDGET_KEY } from '@phosphor/shared/subagent-fleet'
import { CommandApprovalSheet } from './CommandApprovalSheet'
import { parseCommandApproval } from '@shared/command-approval'
import { AnsiText } from './AnsiText'

/** Modal host for extension dialogs (select / confirm / input / editor). */
export function ExtensionDialogHost(): React.JSX.Element | null {
  useRemoteLanesStore((s) => s.hosts)
  const dialog = useExtensionUiStore((s) => s.dialogs[0])
  if (!dialog) return <LaneChangesOverlay />
  if (!canControlSession(dialog.sessionId))
    return (
      <div
        role="status"
        className="bg-surface border-border fixed bottom-4 right-4 z-50 max-w-lg rounded border p-4 shadow-lg"
      >
        <p>{dialog.request.title}</p>
        {'message' in dialog.request && <p>{dialog.request.message}</p>}
        {'options' in dialog.request && <p>{dialog.request.options.join(' · ')}</p>}
        <p className="text-text-secondary text-sm">Read-only. Only the controller can answer.</p>
        <RemoteLaneControls sessionId={dialog.sessionId} />
      </div>
    )
  // A permission gate asking to run a command is a review, not a question:
  // the command is the content and the generic sheet rendered it as a title.
  const approval = parseCommandApproval(dialog.request)
  if (approval) {
    return <CommandApprovalSheet key={dialog.request.id} dialog={dialog} approval={approval} />
  }
  const generic = <DialogSheet key={dialog.request.id} dialog={dialog} />
  return dialog.request.method === 'confirm' &&
    dialog.request.title.startsWith(CONFIRM_TITLE_PREFIX) ? (
    <AgentDialog key={`${dialog.sessionId}:${dialog.request.id}`} dialog={dialog}>
      {generic}
    </AgentDialog>
  ) : (
    generic
  )
}

/**
 * Notification stack (extension notify, app notices, lane completions).
 *
 * Top-right, hanging just below the title bar: that corner is empty in every
 * layout, it is near where the eye rests on the top bar's session title, and
 * nothing there is covered at the bottom edge where the composer lives.
 *
 * The clocks stop while the pointer is on a card (reading one should not make
 * it vanish mid-sentence) and while the window is in the background (a lane
 * that finishes while you are in another app is still waiting when you come
 * back). Only blur/focus EVENTS pause — an unmapped E2E window never focuses,
 * and reading `document.hasFocus()` at mount would freeze its notices forever.
 */
export function ToastHost(): React.JSX.Element {
  const toasts = useExtensionUiStore((s) => s.toasts)
  const drawerOpen = useNotificationsStore((s) => s.open)
  useEffect(() => {
    const { setToastsPaused } = useExtensionUiStore.getState()
    const onBlur = (): void => setToastsPaused('blur', true)
    const onFocus = (): void => setToastsPaused('blur', false)
    window.addEventListener('blur', onBlur)
    window.addEventListener('focus', onFocus)
    return () => {
      window.removeEventListener('blur', onBlur)
      window.removeEventListener('focus', onFocus)
      setToastsPaused('blur', false)
      setToastsPaused('hover', false)
    }
  }, [])
  return createPortal(
    // Gaps never swallow a click (each card opts back in). Above anchored popups
    // (`useAnchoredMenu`, z 100), so a notice never lands under an open inspector.
    <ol
      aria-label="Notifications"
      aria-live="polite"
      data-testid="toast-stack"
      className={clsx(
        'toast-stack pointer-events-none fixed top-12 z-[110] flex w-[22rem] max-w-[calc(100vw-1rem)] flex-col',
        // Beside the open drawer, not over its first rows.
        drawerOpen ? 'right-[calc(var(--px-drawer-width)+0.5rem)]' : 'right-2',
      )}
    >
      {toasts.map((toast) => (
        <ToastCard key={toast.id} toast={toast} />
      ))}
    </ol>,
    document.body,
  )
}

/**
 * Widget keys this slot must not render: they carry a machine payload for a
 * specific component, the way the structured status keys do. pi-subagents
 * publishes its background-run tree on `subagent-async` as one line of
 * `PI_SUBAGENT_ASYNC_JSON:` (its documented host protocol for RPC clients);
 * printed as lines, that blob filled the space above the composer. Its
 * `subagent-inspect` replies are correlated by request id and, per the same
 * protocol, must never be rendered.
 */
const STRUCTURED_WIDGET_KEYS = new Set([
  SUBAGENT_ASYNC_WIDGET_KEY,
  SUBAGENT_INSPECT_WIDGET_KEY,
  'phosphor-subagent-save',
])

/** Composer widget slots (extension setWidget). */
export function WidgetSlot({
  sessionId,
  placement,
}: {
  sessionId: string
  placement: 'aboveEditor' | 'belowEditor'
}): React.JSX.Element | null {
  const widgets = useExtensionUiStore((s) => s.widgets[sessionId])
  const entries = Object.entries(widgets ?? {}).filter(
    ([key, w]) => w.placement === placement && !STRUCTURED_WIDGET_KEYS.has(key),
  )
  if (entries.length === 0) return null
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-1.5 px-1 pb-2">
      {entries.map(([key, widget]) => (
        <div
          key={key}
          className="border-border bg-bg-secondary/70 rounded-lg border px-3 py-1.5 font-mono text-sm leading-relaxed"
        >
          {widget.lines.map((line, i) => (
            <div key={i} className="whitespace-pre-wrap">
              <AnsiText text={line} />
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}
