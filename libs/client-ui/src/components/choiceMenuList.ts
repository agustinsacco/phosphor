import { useMemo } from 'react'
import type { MenuChoice } from './ChoiceMenu'

/** One ↑/↓ stop: a choice, or one of its expanded rows. */
export interface Item {
  choice: number
  sub?: number
  id: string
}

const stopIndex = (items: Item[], choice: number, sub: number | undefined): number =>
  items.findIndex((item) => item.choice === choice && item.sub === sub)

/** Where ↑/↓ starts: the menu's current value, or the first stop. */
const startIndex = (items: Item[], choices: MenuChoice[], value: string): number => {
  const choice = choices.findIndex((c) => c.value === value)
  return choice < 0 ? 0 : Math.max(0, stopIndex(items, choice, undefined))
}

/** What the menu can ask its list to do. */
interface ChoiceItems {
  active?: Item
  hover: (choice: number, sub?: number) => void
  run: (choice: number, sub?: number) => void
  focusTo: (where: 'first' | 'last' | 'next' | 'prev') => void
  disclose: (direction: 1 | -1) => boolean
  start: () => void
}

/**
 * The list's own focus model: every choice is a stop, and the open choice's rows
 * are stops too, in visual order. ↑/↓ walks them, → and ← open and close a
 * choice, Home and End jump to the ends, and a stop never lands on a disabled row.
 */
export function useChoiceItems(args: {
  choices: MenuChoice[]
  /** The listbox id, which prefixes every row id `aria-activedescendant` names. */
  id: string
  value: string
  expanded?: string | null
  index: number
  setIndex: (index: number) => void
  /** The caller owns what stays open: the hook asks, the caller decides. */
  onExpand?: (value: string) => void
  /** A stop ran: the menu's value changed, or one of a choice's rows acted. */
  onRun: (choice: MenuChoice, sub: number | undefined) => void
}): ChoiceItems {
  const { choices, id, value, expanded, index, setIndex, onRun, onExpand } = args
  const items = useMemo<Item[]>(
    () =>
      choices.flatMap((choice, i) => [
        { choice: i, id: `${id}-${i}` },
        ...(expanded === choice.value
          ? (choice.subRows ?? []).map((_, j) => ({ choice: i, sub: j, id: `${id}-${i}-${j}` }))
          : []),
      ]),
    [choices, expanded, id],
  )
  const usable = useMemo(
    () => items.filter((item) => !choices[item.choice]?.disabled),
    [items, choices],
  )
  const active = items[index]
  const go = (choice: number, sub?: number): void => {
    const at = stopIndex(items, choice, sub)
    if (at >= 0) setIndex(at)
  }
  const run = (choice: number, sub?: number): void => {
    const at = stopIndex(items, choice, sub)
    const item = at < 0 ? undefined : items[at]
    const target = item ? choices[item.choice] : undefined
    if (!item || !target || target.disabled) return
    onRun(target, item.sub)
  }
  const focusTo = (where: 'first' | 'last' | 'next' | 'prev'): void => {
    const edge =
      where === 'first' ? usable[0] : where === 'last' ? usable[usable.length - 1] : undefined
    if (edge) {
      setIndex(items.indexOf(edge))
      return
    }
    const at = usable.findIndex((item) => item === active)
    const step = where === 'next' ? 1 : -1
    const next = usable[((at < 0 ? 0 : at) + step + usable.length) % usable.length]
    if (next) setIndex(items.indexOf(next))
  }
  /** → opens a choice's rows; ← closes them, or steps back out of one. */
  const disclose = (direction: 1 | -1): boolean => {
    const choice = active ? choices[active.choice] : undefined
    if (!onExpand || !active || !choice) return false
    const openHere = expanded === choice.value
    if (direction === 1) {
      if (!choice.subRows?.length || openHere) return false
      onExpand(choice.value)
      return true
    }
    if (active.sub !== undefined) {
      go(active.choice)
      onExpand(choice.value)
      return true
    }
    if (!openHere || !choice.subRows?.length) return false
    onExpand(choice.value)
    return true
  }
  return {
    active,
    hover: go,
    run,
    focusTo,
    disclose,
    start: () => setIndex(startIndex(items, choices, value)),
  }
}

/** The keys that move the list's own focus, and where each one goes. */
export const focusKey = (key: string): 'first' | 'last' | 'next' | 'prev' | undefined =>
  key === 'Home'
    ? 'first'
    : key === 'End'
      ? 'last'
      : key === 'ArrowDown'
        ? 'next'
        : key === 'ArrowUp'
          ? 'prev'
          : undefined
