import { useState } from 'react'
import clsx from 'clsx'
import { TooltipButton } from '@/components/Tooltip'
import { MenuRow, PopupMenu } from '@/components/PopupMenu'
import { CheckIcon, ChevronDownIcon } from '@/components/icons'
import { CHIP_CLASS, chipTone } from '@/features/chat/composer/ModelChip'
import { TargetUsage } from '@/features/chat/composer/AccountSwitcher'
import type { MoveTarget } from '@/lib/claudeGateway'

/** What a new-lane composer offers: the eligible accounts, and the one-time choice. */
export interface StartAccountSource {
  testIdPrefix: 'home' | 'remote'
  /** Signed-in accounts, best first; null until read. Fewer than two shows nothing. */
  targets: MoveTarget[] | null
  /** undefined: the machine's routing picks, as for any new lane. */
  value: string | undefined
  choose: (accountId: string | undefined) => void
}

/**
 * The new lane's starting Claude account. Choosing one bills only this lane's
 * first spawn there; routing and the pinned account do not change. The start
 * fails rather than fall back if that account cannot serve it.
 */
export function StartAccountPicker({
  source,
}: {
  source: StartAccountSource
}): React.JSX.Element | null {
  const [open, setOpen] = useState(false)
  const { targets, value } = source
  if (!targets || targets.length < 2) return null
  const chosen = targets.find((t) => t.id === value)
  const pick = (id: string | undefined) => {
    setOpen(false)
    source.choose(id)
  }
  return (
    <div className="relative shrink-0">
      <TooltipButton
        data-testid={`${source.testIdPrefix}-account-picker`}
        onClick={() => setOpen(!open)}
        tooltip={
          chosen
            ? `Starts on ${chosen.label}. Routing is unchanged.`
            : 'Starting account · routing picks'
        }
        className={clsx(CHIP_CLASS, 'flex items-center gap-1 rounded-md', chipTone(open))}
      >
        <span className="max-w-[12rem] truncate">{chosen?.label ?? 'Auto account'}</span>
        <ChevronDownIcon size={10} className="text-text-tertiary" />
      </TooltipButton>
      {open && (
        <PopupMenu
          onClose={() => setOpen(false)}
          className="absolute bottom-full right-0 mb-2 w-72 max-w-[92vw] py-1"
          fitViewport
        >
          <MenuRow active={false} onClick={() => pick(undefined)}>
            <span className="flex-1">
              <span className="block">Auto</span>
              <span className="text-text-tertiary block text-2xs">This machine’s routing</span>
            </span>
            {!chosen && <CheckIcon className="text-text" />}
          </MenuRow>
          {targets.map((target) => (
            <MenuRow key={target.id} active={false} onClick={() => pick(target.id)}>
              <span className="min-w-0 flex-1">
                <span className="block truncate">{target.label}</span>
                <TargetUsage usage={target.usage} />
              </span>
              {target.held && <span className="text-warning shrink-0 text-2xs">held</span>}
              {chosen?.id === target.id && <CheckIcon className="text-text" />}
            </MenuRow>
          ))}
        </PopupMenu>
      )}
    </div>
  )
}
