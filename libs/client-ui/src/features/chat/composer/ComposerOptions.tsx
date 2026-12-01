import { useRef, useState, type ReactNode } from 'react'
import { ActionSheet } from '@/components/ActionSheet'
import { iconButtonClass } from '@/components/ComposerButtons'
import { TooltipButton } from '@/components/Tooltip'
import { StatusStrip } from '@/features/extension-ui/StatusStrip'
import { useChatStore } from '@/stores/chat'
import { ContextReadout } from './ContextReadout'
import { ContextSourcesMenu } from './ContextSourcesMenu'
import { ContinueButton } from './ContinueButton'
import { namedProvider } from './ModelChip'
import { ModelPicker } from './ModelPicker'
import { SwarmSwitch } from './SwarmSwitch'

function SlidersIcon(): React.JSX.Element {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M4 7h10M18 7h2M4 17h4M12 17h8" />
      <circle cx="16" cy="7" r="2" />
      <circle cx="10" cy="17" r="2" />
    </svg>
  )
}

function OptionRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="composer-options-row">
      <span className="composer-options-label">{label}</span>
      <div className="composer-options-control">{children}</div>
    </div>
  )
}

/**
 * The phone composer's one options button and its sheet: the model and thinking level,
 * Swarm, the context meter, Rules, Continue and the status chips (Subagents among them),
 * each the same control the Desktop composer shows around its box, opening its own menu.
 */
export function ComposerOptions({
  sessionId,
  workspacePath,
}: {
  sessionId: string
  workspacePath: string
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const provider = namedProvider(useChatStore((s) => s.sessions[sessionId]?.meta?.model?.provider))
  return (
    <>
      <TooltipButton
        ref={trigger}
        type="button"
        aria-label="Composer options"
        aria-haspopup="dialog"
        aria-expanded={open}
        tooltip="Model, Swarm, context and rules"
        onClick={() => setOpen(true)}
        className={iconButtonClass}
      >
        <SlidersIcon />
      </TooltipButton>
      {open && (
        <ActionSheet
          label="Composer options"
          returnFocus={trigger.current}
          onClose={() => setOpen(false)}
        >
          <div className="composer-options" data-testid="composer-options">
            <OptionRow label="Model">
              <ModelPicker sessionId={sessionId} />
            </OptionRow>
            {provider && <OptionRow label="Served by">{provider}</OptionRow>}
            <OptionRow label="Delegation">
              <SwarmSwitch sessionId={sessionId} />
            </OptionRow>
            <OptionRow label="Context">
              <ContextReadout sessionId={sessionId} />
            </OptionRow>
            <OptionRow label="Instructions">
              <ContextSourcesMenu workspacePath={workspacePath} sessionId={sessionId} />
            </OptionRow>
            <OptionRow label="Continue">
              <ContinueButton sessionId={sessionId} />
            </OptionRow>
            <StatusStrip sessionId={sessionId} />
          </div>
        </ActionSheet>
      )}
    </>
  )
}
