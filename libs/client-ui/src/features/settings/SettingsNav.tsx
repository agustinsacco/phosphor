import { Fragment } from 'react'
import clsx from 'clsx'
import { Select } from '@/components/form'
import { TooltipButton } from '@/components/Tooltip'
import type { SettingsSection } from './settingsIndex'
import type { SettingsMachineChoice } from './SettingsMachineScope'
import type { SettingsMachine, SettingsTab } from './settingsUiStore'

/**
 * Device sections, then the Configure selector and the chosen machine's
 * sections. A column beside the panel; a scrolling strip above it when narrow.
 */
export function SettingsNav({
  sections,
  nested,
  selected,
  counts,
  choices,
  machine,
  onTab,
  onMachine,
  compact,
}: {
  sections: readonly SettingsSection[]
  /** Installed extension tabs, listed under Extensions. */
  nested: readonly SettingsSection[]
  /** The open tab; null while search results are listed. */
  selected: SettingsTab | null
  counts: Map<SettingsTab, number> | null
  choices: readonly SettingsMachineChoice[]
  machine: SettingsMachineChoice | null
  onTab: (tab: SettingsTab) => void
  onMachine: (machine: SettingsMachine) => void
  /** A phone: the sections wrap, unless Configure's sections make one strip to scroll. */
  compact: boolean
}): React.JSX.Element {
  const button = (section: SettingsSection, isNested = false): React.JSX.Element => (
    <NavButton
      key={section.id}
      label={section.label}
      nested={isNested}
      selected={
        selected === section.id ||
        (section.id === 'extensions' && nested.some((tab) => tab.id === selected))
      }
      count={counts ? (counts.get(section.id) ?? 0) : null}
      compact={compact}
      onClick={() => onTab(section.id)}
    />
  )
  const machineSections = sections.filter((section) => section.scope === 'machine')
  return (
    <nav aria-label="Settings sections" className={navClass(compact, machine !== null)}>
      {sections.filter((section) => section.scope === 'device').map((section) => button(section))}
      {machine && (
        <ConfigurePicker
          choices={choices}
          machine={machine}
          onMachine={onMachine}
          compact={compact}
        />
      )}
      {machineSections.map((section) => (
        <Fragment key={section.id}>
          {button(section)}
          {section.id === 'extensions' && nested.map((tab) => button(tab, true))}
        </Fragment>
      ))}
    </nav>
  )
}

/** Configure: beside the panel, its own row so the whole name fits; capped in the compact strip. */
function ConfigurePicker({
  choices,
  machine,
  onMachine,
  compact,
}: {
  choices: readonly SettingsMachineChoice[]
  machine: SettingsMachineChoice
  onMachine: (machine: SettingsMachine) => void
  compact: boolean
}): React.JSX.Element {
  return (
    <div
      className={clsx(
        'flex shrink-0 items-center gap-2 px-2.5',
        !compact && 'md:mb-1 md:mt-3 md:flex-col md:items-stretch md:gap-1',
      )}
    >
      <span
        aria-hidden="true"
        className={clsx(
          'text-text-tertiary hidden font-mono text-xs font-semibold uppercase tracking-wider',
          compact ? 'md:inline' : 'md:block',
        )}
      >
        Configure
      </span>
      <Select
        label="Configure"
        title={machine.label}
        value={machine.id}
        options={choices.map((choice) => ({ value: choice.id, label: choice.label }))}
        disabled={choices.length < 2}
        onChange={onMachine}
        className={clsx(
          'min-w-0 max-w-56 flex-1 truncate rounded-md px-1.5 py-1',
          !compact && 'md:w-full md:max-w-none',
        )}
      />
    </div>
  )
}

/** A column beside the panel; on a phone, a strip that wraps, or scrolls under Configure. */
function navClass(compact: boolean, configuring: boolean): string {
  return clsx(
    '-mx-1 min-h-0 flex px-1 md:mx-0 md:px-0',
    !compact && 'gap-0.5 overflow-x-auto md:block md:flex-1 md:overflow-y-auto',
    compact && 'flex-none gap-1',
    // Host Configure can add many sections: scroll the long strip, not the panel out of view.
    compact &&
      (configuring
        ? 'flex-nowrap overflow-x-auto [scrollbar-color:var(--px-scrollbar)_transparent] [scrollbar-width:thin]'
        : 'flex-wrap overflow-visible'),
  )
}

/**
 * One sidebar entry. Nested entries (an extension's own tab) indent under
 * Extensions in the sidebar and sit inline in the narrow strip. While
 * searching, each shows its match count and dims without any.
 */
function NavButton({
  label,
  nested,
  selected,
  count,
  compact,
  onClick,
}: {
  label: string
  nested: boolean
  selected: boolean
  count: number | null
  /** Wraps a long label instead of widening the strip, at the smaller size. */
  compact: boolean
  onClick: () => void
}): React.JSX.Element {
  return (
    <TooltipButton
      onClick={onClick}
      aria-current={selected ? 'page' : undefined}
      data-nested={nested || undefined}
      className={clsx(
        'flex shrink-0 items-center gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors md:mb-0.5',
        nested && 'md:border-border md:ml-4 md:rounded-none md:border-l md:py-1 md:pl-3',
        compact
          ? 'max-w-full whitespace-normal text-[length:var(--text-sm)] [overflow-wrap:anywhere]'
          : clsx(
              'whitespace-nowrap',
              nested ? 'text-base md:w-[calc(100%-1rem)]' : 'text-lg md:w-full',
            ),
        selected
          ? clsx('bg-bg-secondary text-text font-medium', nested && 'md:bg-transparent')
          : 'text-text-secondary hover:text-text',
        count === 0 && 'opacity-40',
      )}
    >
      {label}
      {count !== null && count > 0 && (
        <span
          aria-hidden="true"
          className="bg-accent-soft text-accent ml-auto rounded-full px-1.5 text-2xs font-medium tabular-nums"
        >
          {count}
        </span>
      )}
    </TooltipButton>
  )
}
