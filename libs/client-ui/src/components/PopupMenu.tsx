import { createPortal } from 'react-dom'
import { useAnchoredMenu, useCompactLift } from './useAnchoredMenu'
import { usePlatform } from '@/platform/Platform'
import { useEscapeKey } from './Modal'
import { TooltipButton } from '@/components/Tooltip'
import { useEffect, useRef } from 'react'

/**
 * Anchored popup list used by the command menu, @-mentions and pickers.
 * Handles outside-click dismissal and keeps the active row scrolled into view.
 *
 * `triggerRef` is what makes a click-toggled menu closeable. Without it the
 * trigger button counts as "outside": mousedown closes the menu, then the
 * button's own click re-opens it, so the menu never appears to close. Every
 * click-toggled caller must pass the ref of the element that toggles it.
 * (Menus opened by typing — `/`, `@` — have no trigger and can omit it.)
 */
export function PopupMenu({
  children,
  onClose,
  className,
  triggerRef,
  fitViewport = false,
  escapeContainer = false,
  withinOverlay = false,
  role,
  id,
  ariaLabel,
  ariaActiveDescendant,
  tabIndex,
}: {
  children: React.ReactNode
  onClose: () => void
  className?: string
  triggerRef?: React.RefObject<HTMLElement | null>
  fitViewport?: boolean
  escapeContainer?: boolean
  /** A body-portaled overlay already owns positioning and stacking. */
  withinOverlay?: boolean
  /**
   * `listbox` for a typeahead list whose rows are `MenuRow role="option"`.
   * Pair with `ariaActiveDescendant` so a screen reader follows the ↑/↓
   * highlight, which lives on the rows and never moves DOM focus off the
   * textarea.
   */
  role?: 'listbox'
  id?: string
  ariaLabel?: string
  ariaActiveDescendant?: string
  tabIndex?: number
}): React.JSX.Element {
  const compact = usePlatform().formFactor === 'compact'
  const ref = useRef<HTMLDivElement>(null)
  const computedStyle = fitViewport ? { maxWidth: 'calc(100vw - 2rem)' } : undefined
  const anchored = !compact && escapeContainer && fitViewport && !!triggerRef
  const upward = !!className?.includes('bottom-full')
  const anchorStyle = useAnchoredMenu(triggerRef, ref, anchored, upward)
  const [liftStyle, liftMarker] = useCompactLift(compact && upward)

  useEscapeKey(onClose)

  useTriggerHintHidden(triggerRef)

  useEffect(() => {
    const handler = (event: MouseEvent): void => {
      const target = event.target as Node
      if (ref.current?.contains(target)) return
      // The trigger toggles on click; letting mousedown close here first would
      // make that click a re-open.
      if (triggerRef?.current?.contains(target)) return
      onClose()
    }
    window.addEventListener('mousedown', handler)
    return () => {
      window.removeEventListener('mousedown', handler)
    }
  }, [onClose, triggerRef])

  const menu = (
    <div
      ref={ref}
      style={{ ...computedStyle, ...anchorStyle, ...liftStyle }}
      // Keep menus clickable inside titlebar drag regions.
      data-popup-menu
      data-compact-menu={compact || undefined}
      role={role}
      tabIndex={tabIndex}
      id={id}
      aria-label={ariaLabel}
      aria-activedescendant={ariaActiveDescendant}
      className={`border-border bg-surface-raised z-30 overflow-hidden rounded-lg border shadow-lg ${className ?? ''}`}
    >
      {children}
    </div>
  )
  const placed = !withinOverlay && (compact || anchored) ? createPortal(menu, document.body) : menu
  return (
    <>
      {liftMarker}
      {placed}
    </>
  )
}

/** Do not float the trigger's hint over the menu it already opened. */
function useTriggerHintHidden(triggerRef: React.RefObject<HTMLElement | null> | undefined): void {
  useEffect(() => {
    const trigger = triggerRef?.current
    if (!trigger) return
    const previous = trigger.getAttribute('data-tooltip-open')
    trigger.setAttribute('data-tooltip-open', 'true')
    return () => {
      if (previous === null) trigger.removeAttribute('data-tooltip-open')
      else trigger.setAttribute('data-tooltip-open', previous)
    }
  }, [triggerRef])
}

/** One row in a popup menu. */
export interface MenuRowProps {
  type?: 'button'
  active: boolean
  /** `option` inside a `PopupMenu role="listbox"`; the id is what its `aria-activedescendant` names. */
  id?: string
  role?: 'option'
  ariaSelected?: boolean
  /**
   * What a screen reader hears in place of the row's markup, for a row whose
   * markup is icons and abbreviations. The disclosure rows need it.
   */
  ariaLabel?: string
  /**
   * Renders the row inert: no click, no hover highlight, dimmed. Callers must
   * also skip disabled rows in their own ↑/↓ handling — this only stops the
   * pointer.
   */
  disabled?: boolean
  onClick: () => void
  onHover?: () => void
  title?: string
  /**
   * A secondary control for the row (the model picker's pin toggle).
   *
   * It renders as a SIBLING overlaying the row's right edge, never as a child:
   * the row itself is a `<button>`, and a nested button is invalid HTML that
   * browsers recover from by hoisting it out — which silently breaks both
   * controls. The row gets extra right padding so its content clears it.
   */
  trailing?: React.ReactNode
  /** `data-testid` on the row button, so a suite can select rows and not their controls. */
  testId?: string
  children: React.ReactNode
}

export function MenuRow({
  type,
  active,
  disabled,
  onClick,
  onHover,
  title,
  trailing,
  testId,
  id,
  role,
  ariaSelected,
  ariaLabel,
  children,
}: MenuRowProps): React.JSX.Element {
  const ref = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (active) ref.current?.scrollIntoView({ block: 'nearest' })
  }, [active])

  const row = (
    <TooltipButton
      ref={ref}
      type={type}
      id={id}
      role={role}
      aria-label={ariaLabel}
      aria-selected={ariaSelected}
      onMouseMove={disabled ? undefined : onHover}
      onClick={disabled ? undefined : onClick}
      disabled={disabled}
      title={title}
      data-testid={testId}
      className={`flex w-full items-center gap-2.5 py-1 pl-3 text-left text-lg transition-colors ${
        trailing ? 'pr-9' : 'pr-3'
      } ${
        disabled
          ? 'cursor-not-allowed opacity-45'
          : `cursor-pointer ${active ? 'bg-bg-secondary' : 'hover:bg-bg-secondary'}`
      }`}
    >
      {children}
    </TooltipButton>
  )

  if (!trailing) return row
  return (
    // `group/row` lets a trailing control fade in on row hover — it is a
    // sibling of the row, so it cannot use the row's own :hover. `presentation`
    // keeps the wrapper out of the way of the `listbox` that owns this row.
    <div role="presentation" className="group/row relative">
      {row}
      <span className="absolute right-1.5 top-1/2 flex -translate-y-1/2 items-center">
        {trailing}
      </span>
    </div>
  )
}
