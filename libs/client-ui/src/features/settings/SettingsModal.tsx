import { TooltipButton } from '@/components/Tooltip'
import { ModalOverlay } from '@/components/Modal'
import { CloseIcon } from '@/components/icons'
import { guardHostDrafts, unsavedDraftHost } from './machine/machineSettingsDrafts'
import { useSettingsUiStore } from './settingsUiStore'
import { SettingsSurface } from './SettingsSurface'

/** Desktop's Settings: the shared surface in a dialog. */
export function SettingsModal(): React.JSX.Element | null {
  const open = useSettingsUiStore((s) => s.open)
  if (!open) return null
  // Closing asks about an unsaved Host draft first, as leaving its section does.
  const close = (): void =>
    guardHostDrafts(unsavedDraftHost())(() => useSettingsUiStore.getState().setOpen(false))
  return (
    <ModalOverlay onClose={close} z={40}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Settings"
        className="border-border bg-bg relative flex h-[82vh] w-[min(1040px,94vw)] overflow-hidden rounded-lg border shadow-2xl md:h-[76vh]"
      >
        {/* The gutter under the close button keeps the scope-line banner and its
            right-aligned controls clear at the top of every tab, not only the scoped
            ones. The button's resting background masks content that scrolls beneath it. */}
        <SettingsSurface title="Settings" asideClassName="pr-12" panelClassName="pt-14 md:pt-14" />
        <TooltipButton
          onClick={close}
          aria-label="Close settings"
          className="text-text-tertiary hover:text-text hover:bg-bg-secondary bg-bg absolute right-4 top-4 z-10 flex h-7 w-7 items-center justify-center rounded-md transition-colors"
        >
          <CloseIcon size={14} />
        </TooltipButton>
      </div>
    </ModalOverlay>
  )
}
