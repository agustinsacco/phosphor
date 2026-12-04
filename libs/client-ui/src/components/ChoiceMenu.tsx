import { useEffect, useId, useMemo, useRef, useState, Fragment } from 'react'
import { PopupMenu, MenuRow } from './PopupMenu'
import { focusKey, useChoiceItems, type Item } from './choiceMenuList'
import { TooltipButton } from './Tooltip'
import { CheckIcon, ChevronDownIcon } from './icons'

/** A row under an expanded choice. It acts; it is not one of the menu's choices. */
export interface MenuSubRow {
  key: string
  label: React.ReactNode
  /** Running it also closes the menu, the way choosing does. */
  onSelect: () => void
  /**
   * What a screen reader hears. Name the action (`Open …`), because a sub-row is
   * never the list's selected value and says so by carrying no `aria-selected`.
   */
  ariaLabel: string
}

export interface MenuChoice {
  value: string
  label: React.ReactNode
  disabled?: boolean
  /** A control on the row's right edge — the row is a button, so never a child of it. */
  trailing?: React.ReactNode
  /** What `expanded` shows under this choice. Only one choice expands at a time. */
  subRows?: MenuSubRow[]
}

export interface ChoiceMenuProps {
  value: string
  choices: MenuChoice[]
  onChange: (value: string) => void
  label: string
  children: React.ReactNode
  header?: React.ReactNode
  placement?: 'above' | 'below'
  triggerClassName?: string
  bordered?: boolean
  escapeContainer?: boolean
  /** The list is about to show, by click or keyboard. */
  onOpen?: () => void
  /** The value whose rows show, if any. A menu discloses one choice at a time. */
  expanded?: string | null
  /** The caller owns it: the menu asks, the caller decides what stays open. */
  onExpand?: (value: string) => void
  /**
   * Values that sit below the scroll, always readable. A long list can put its
   * last rows past the window's bottom edge, and a chooser whose footer is
   * off-screen is a chooser that lost its actions.
   */
  pinned?: string[]
}

/** A choice, and while it is open, the rows it discloses. */
function ChoiceRows({
  choice,
  at,
  listId,
  value,
  active,
  expanded,
  onHover,
  onRun,
}: {
  choice: MenuChoice
  /** Its place in the menu's `choices`, which names its row id. */
  at: number
  listId: string
  value: string
  /** The stop the list is on, so a row can tell whether it is the one. */
  active?: Item
  expanded: boolean
  onHover: (choice: number, sub?: number) => void
  onRun: (choice: number, sub?: number) => void
}): React.JSX.Element {
  return (
    <Fragment key={choice.value}>
      <MenuRow
        type="button"
        active={active?.choice === at && active.sub === undefined}
        disabled={choice.disabled}
        id={`${listId}-${at}`}
        role="option"
        ariaSelected={choice.value === value}
        trailing={choice.trailing}
        onHover={() => onHover(at)}
        onClick={() => onRun(at)}
      >
        <span className="min-w-0 flex-1 py-1 text-base">{choice.label}</span>
        {choice.value === value && <CheckIcon className="text-accent shrink-0" />}
      </MenuRow>
      {expanded &&
        // A disclosed row is a stop in the list, so it takes the listbox's row
        // role and an id `aria-activedescendant` can name. It is not a value, so
        // it carries no `aria-selected`; its label says what choosing it does.
        choice.subRows?.map((sub, j) => (
          <MenuRow
            key={sub.key}
            type="button"
            active={active?.choice === at && active.sub === j}
            role="option"
            ariaLabel={sub.ariaLabel}
            id={`${listId}-${at}-${j}`}
            testId="menu-sub-row"
            onHover={() => onHover(at, j)}
            onClick={() => onRun(at, j)}
          >
            <span className="text-text-secondary flex min-w-0 flex-1 items-center gap-1.5 py-1 pl-2.5 text-base">
              {sub.label}
            </span>
          </MenuRow>
        ))}
    </Fragment>
  )
}

/**
 * The open list. With a pinned footer it is a column — a header that stays, a
 * list that scrolls, a footer that stays — because a chooser whose footer is
 * off-screen has lost its actions. Without one it scrolls as a whole, the way
 * every other chooser in the app does.
 */
function ChoicePopup({
  triggerRef,
  onClose,
  id,
  label,
  placement,
  escapeContainer,
  header,
  active,
  rows,
  footer,
}: {
  triggerRef: React.RefObject<HTMLButtonElement | null>
  onClose: () => void
  id: string
  label: string
  placement: 'above' | 'below'
  escapeContainer: boolean
  header?: React.ReactNode
  active?: Item
  rows: React.ReactNode
  footer?: React.ReactNode
}): React.JSX.Element {
  return (
    <PopupMenu
      triggerRef={triggerRef}
      onClose={onClose}
      role="listbox"
      id={id}
      ariaLabel={label}
      tabIndex={-1}
      ariaActiveDescendant={active?.id}
      className={`[&:focus-visible]:outline-accent outline-none focus-visible:ring-1 focus-visible:ring-accent absolute left-0 z-40 max-h-[70vh] w-72 ${
        footer ? 'flex flex-col' : 'overflow-y-auto py-1'
      } ${placement === 'above' ? 'bottom-full mb-1' : 'top-full mt-1'}`}
      fitViewport
      escapeContainer={escapeContainer}
    >
      {/* role=presentation keeps these wrappers out of the listbox's own tree. */}
      {header && (
        <div role="presentation" className="shrink-0">
          {header}
        </div>
      )}
      <div
        role="presentation"
        className={footer ? 'min-h-0 flex-1 overflow-y-auto py-1' : 'contents'}
      >
        {rows}
      </div>
      {footer && (
        <div role="presentation" className="border-border bg-surface-raised shrink-0 border-t py-1">
          {footer}
        </div>
      )}
    </PopupMenu>
  )
}

/**
 * A focus-owned single-choice menu over the shared anchored popup.
 */
export function ChoiceMenu({
  value,
  choices,
  onChange,
  label,
  children,
  header,
  placement = 'below',
  triggerClassName,
  bordered = false,
  escapeContainer = false,
  onOpen,
  expanded,
  onExpand,
  pinned,
}: ChoiceMenuProps): React.JSX.Element {
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const [index, setIndex] = useState(0)
  const close = (): void => {
    setOpen(false)
    trigger.current?.focus()
  }
  const runChoice = (choice: MenuChoice, sub: number | undefined): void => {
    if (sub === undefined) onChange(choice.value)
    else choice.subRows?.[sub]?.onSelect()
    close()
  }
  const menu = useChoiceItems({
    choices,
    id,
    value,
    expanded,
    index,
    setIndex,
    onRun: runChoice,
    onExpand,
  })
  useEffect(() => {
    if (open) document.getElementById(id)?.focus()
  }, [open, id])
  const pinnedSet = useMemo(() => new Set(pinned ?? []), [pinned])
  const stops = choices.map((c, i) => ({ c, i }))
  const rows = (subset: typeof stops): React.JSX.Element[] =>
    subset.map(({ c, i }) => (
      <ChoiceRows
        key={c.value}
        choice={c}
        at={i}
        listId={id}
        value={value}
        active={menu.active}
        expanded={expanded === c.value}
        onHover={menu.hover}
        onRun={menu.run}
      />
    ))
  return (
    <div
      className="relative min-w-0"
      onKeyDown={(event) => {
        const focus = focusKey(event.key)
        if (focus) {
          event.preventDefault()
          if (!open) {
            onOpen?.()
            setOpen(true)
            menu.start()
            return
          }
          menu.focusTo(focus)
        } else if (open && (event.key === 'ArrowRight' || event.key === 'ArrowLeft')) {
          if (menu.disclose(event.key === 'ArrowRight' ? 1 : -1)) event.preventDefault()
        } else if (open && (event.key === 'Enter' || event.key === ' ')) {
          event.preventDefault()
          if (menu.active) menu.run(menu.active.choice, menu.active.sub)
        } else if (open && event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          close()
        } else if (event.key === 'Tab') setOpen(false)
      }}
    >
      <TooltipButton
        ref={trigger}
        type="button"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        className={
          triggerClassName ??
          `text-text-secondary hover:text-text hover:bg-sidebar-hover flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-left text-base transition-colors ${bordered ? 'border-border border' : ''}`
        }
        onClick={() => {
          menu.start()
          if (!open) onOpen?.()
          setOpen(!open)
        }}
      >
        <span
          className={`flex min-w-0 flex-1 items-center ${triggerClassName ? 'gap-2.5' : 'gap-2'}`}
        >
          {children}
        </span>
        <ChevronDownIcon size={12} />
      </TooltipButton>
      {open && (
        <ChoicePopup
          triggerRef={trigger}
          onClose={close}
          id={id}
          label={label}
          placement={placement}
          escapeContainer={escapeContainer}
          header={header}
          active={menu.active}
          rows={rows(stops.filter(({ c }) => !pinnedSet.has(c.value)))}
          footer={
            pinnedSet.size ? rows(stops.filter(({ c }) => pinnedSet.has(c.value))) : undefined
          }
        />
      )}
    </div>
  )
}
