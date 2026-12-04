import { useState } from 'react'
import clsx from 'clsx'
import { ChoiceMenu, type MenuChoice, type MenuSubRow } from '@/components/ChoiceMenu'
import { ChevronIcon } from '@/components/icons'
import { PhosphorLoader } from '@/components/PhosphorLoader'
import { TooltipButton } from '@/components/Tooltip'
import { useNavigation } from '@/navigation/Navigation'
import { localServiceId } from '@/stores/localServiceScope'
import { useMachinesStore } from '@/stores/machines'
import { usePlatform } from '@/platform/Platform'
import { machineLabel, useRemoteLanesStore } from '@/stores/remoteLanes'
import {
  activityText,
  MachineDot,
  MachineGlyph,
  machineStateText,
  otherMachineActivity,
  type MachineActivity,
} from './machineIdentity'
import {
  RUNNING_VISIBLE,
  runningLaneAge,
  runningLaneLabel,
  runningLanesOnHost,
  useLocalRunningLanes,
  type RunningLane,
  type RunningLaneState,
} from './runningLanes'

/** Chooses the lane scope: a machine id, `local` or `all`. */
export type MachineScopeChange = (scope: string) => void

/** Opening the scope menu asks for the machines it lists, as the Machines page does. */
function requestDirectory(): void {
  const machines = useMachinesStore.getState()
  if (!machines.directoryLoaded) void machines.refresh()
}

/**
 * A machine on one line: the mark that says which one, and what its lanes need.
 * The state sits right-aligned in the two classes the closed control uses, so
 * the list and the trigger never disagree about where a machine's words go, and
 * the row costs the same height as every other `ChoiceMenu` row in the app.
 *
 * A machine used to cost two lines and 52px, in a list that had no room for
 * either: the box capped at `max-h-[70vh]` of a window that had 365px left, so
 * the overflow cut the last rows first — and `All machines` and `+ Add machine`
 * are rows. Nothing told you the list went on. They are pinned below the scroll
 * now, and a machine whose words name lanes can open them.
 */
function MachineScopeRow({
  mark,
  label,
  detail,
  detailTestId,
}: {
  /** The glyph and status dot that say which machine this is. */
  mark: React.ReactNode
  label: string
  detail: string
  /** Set on the closed control, whose state the sidebar's own tests read. */
  detailTestId?: string
}): React.JSX.Element {
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      {mark}
      {/* min-w-0 is what lets a long machine name truncate instead of pushing
          the state out of the row; a flex item shrinks no further than its text
          without it. The state yields first, and yields to an ellipsis. */}
      <span className="min-w-0 truncate font-medium">{label}</span>
      <span
        data-testid={detailTestId}
        className="text-text-tertiary ml-auto min-w-0 shrink-[3] truncate text-xs"
      >
        {detail}
      </span>
    </span>
  )
}

/** The mark a running lane's row carries: the same states the machine's words use. */
function LaneMark({ state }: { state: RunningLaneState }): React.JSX.Element {
  if (state === 'working') return <PhosphorLoader size={12} decorative />
  if (state === 'failed') return <span className="text-danger w-3 shrink-0 text-center">✕</span>
  return <span className="bg-warning mx-[3px] size-1.5 shrink-0 rounded-full" />
}

/** One expanded lane: what it is, whether it waits, and how long it has run. */
function RunningLaneRow({ lane }: { lane: RunningLane }): React.JSX.Element {
  const age = runningLaneAge(lane.at)
  return (
    <>
      <LaneMark state={lane.state} />
      <span className="min-w-0 truncate">{lane.title}</span>
      {lane.state !== 'working' && (
        <span
          className={clsx('shrink-0', lane.state === 'failed' ? 'text-danger' : 'text-warning')}
        >
          {lane.state === 'failed' ? 'failed' : 'needs you'}
        </span>
      )}
      {age.text && (
        <span
          data-tooltip={age.tooltip}
          className="text-text-tertiary ml-auto shrink-0 font-mono text-sm tabular-nums"
        >
          {age.text}
        </span>
      )}
    </>
  )
}

/**
 * The control that opens a machine's lanes. It sits on the row's right edge as a
 * sibling of the row's button (`MenuRow.trailing`), because the row is a button
 * and a nested button is invalid HTML. Choosing the machine stays a click on the
 * row; this only opens it.
 */
function Disclosure({
  machine,
  count,
  open,
  onToggle,
}: {
  machine: string
  count: number
  open: boolean
  onToggle: () => void
}): React.JSX.Element {
  return (
    <TooltipButton
      type="button"
      aria-label={`${open ? 'Hide' : 'Show'} the ${count} ${count === 1 ? 'lane' : 'lanes'} on ${machine}`}
      aria-expanded={open}
      onClick={onToggle}
      className="text-text-tertiary hover:text-text hover:bg-sidebar-hover flex size-6 shrink-0 items-center justify-center rounded-md pointer-coarse:size-8"
    >
      <ChevronIcon size={9} strokeWidth={3} expanded={open} />
    </TooltipButton>
  )
}

/** What each row says, keyed like the filter, read from the same stores the sidebar uses. */
function useScopeRows(ids: string[], activity: Record<string, MachineActivity>) {
  const { localLanes } = usePlatform()
  const machines = useMachinesStore((s) => s.machines)
  const now = useMachinesStore((s) => s.nowMs)
  const listing = useMachinesStore((s) => s.loading && !s.directoryLoaded)
  const hosts = useRemoteLanesStore((s) => s.hosts)
  const loading = useRemoteLanesStore((s) => s.snapshotStatus === 'loading')
  const selected = useRemoteLanesStore((s) => s.filter)
  const aggregate = otherMachineActivity(activity, '')
  const showLocal = localLanes && !localServiceId(hosts)
  const detailFor = (id: string): string =>
    id === 'local'
      ? activityText(activity.local!)
      : id === 'all'
        ? activityText(aggregate)
        : machineStateText(
            hosts[id],
            machines.find((m) => m.id === id),
            now,
            loading,
          )
  // All machines has no state of its own. It wears the hollow ring the trigger
  // already wears for it, so no dot implies a status the scope cannot have.
  const mark = (id: string): React.JSX.Element =>
    id === 'all' ? (
      <span
        aria-hidden="true"
        className="border-text-tertiary size-2 shrink-0 rounded-full border"
      />
    ) : (
      <MachineDot state={id === 'local' ? 'ready' : hosts[id]?.state} />
    )
  const row = (id: string): React.JSX.Element => (
    <MachineScopeRow
      mark={
        <>
          <span className="text-text-tertiary">
            <MachineGlyph local={id === 'local' || !!hosts[id]?.local} />
          </span>
          {mark(id)}
        </>
      }
      label={machineLabel(id)}
      detail={detailFor(id)}
    />
  )
  return { selected, detailFor, mark, row, aggregate, showLocal, listing }
}

/** The lanes each scope can disclose, from the same sources its words read. */
function useScopeLanes(): (id: string) => RunningLane[] {
  const hosts = useRemoteLanesStore((s) => s.hosts)
  const local = useLocalRunningLanes()
  return (id) => (id === 'local' ? local : id === 'all' ? [] : runningLanesOnHost(id, hosts[id]))
}

/** What a choice needs to render itself: the row's words, and where its rows go. */
interface ScopeView {
  row: (id: string) => React.JSX.Element
  expanded: string | null
  onToggle: (id: string) => void
  onOpenLane: (lane: RunningLane) => void
  onShowRest: (id: string) => void
}

/**
 * The rows one machine discloses: its running and waiting lanes, at most
 * `RUNNING_VISIBLE` of them, then the rest as one row. Three rows is the budget;
 * the rest live in that machine's own list, so the last row chooses the scope
 * rather than growing the menu past the window's bottom edge.
 */
function machineSubRows(id: string, lanes: RunningLane[], view: ScopeView): MenuSubRow[] {
  const rows: MenuSubRow[] = lanes.slice(0, RUNNING_VISIBLE).map((lane) => ({
    key: lane.key,
    label: <RunningLaneRow lane={lane} />,
    ariaLabel: runningLaneLabel(lane),
    onSelect: () => view.onOpenLane(lane),
  }))
  const more = lanes.length - RUNNING_VISIBLE
  if (more > 0)
    rows.push({
      key: `${id}:more`,
      label: (
        <span className="text-text-tertiary">
          +{more} more on {machineLabel(id)}
        </span>
      ),
      ariaLabel: `Show all ${lanes.length} lanes on ${machineLabel(id)}`,
      onSelect: () => view.onShowRest(id),
    })
  return rows
}

/**
 * One machine's choice: its row, the control that opens it, and the lanes it
 * opens. A machine with nothing running gets neither control nor rows — zero
 * renders nothing, the way the counts above it already do.
 */
function machineChoice(id: string, lanes: RunningLane[], view: ScopeView): MenuChoice {
  return {
    value: id,
    label: view.row(id),
    trailing: lanes.length ? (
      <Disclosure
        machine={machineLabel(id)}
        count={lanes.length}
        open={view.expanded === id}
        onToggle={() => view.onToggle(id)}
      />
    ) : undefined,
    subRows: lanes.length ? machineSubRows(id, lanes, view) : undefined,
  }
}

/**
 * The sidebar's lane scope: which machine's lanes the list below shows. It is
 * a picker, not a page link, so it must not look like the nav rows above it —
 * a divider and a "Lanes on" caption above a bordered field.
 */
export function MachineScopeMenu({
  ids,
  activity,
  onScope,
}: {
  ids: string[]
  activity: Record<string, MachineActivity>
  onScope: MachineScopeChange
}): React.JSX.Element {
  const [expanded, setExpanded] = useState<string | null>(null)
  const { navigate } = useNavigation()
  const lanesFor = useScopeLanes()
  const scope = useScopeRows(ids, activity)
  const view: ScopeView = {
    row: scope.row,
    expanded,
    onToggle: (id) => setExpanded((prev) => (prev === id ? null : id)),
    // A lane is somewhere you can go, so opening it goes there and closes the menu.
    onOpenLane: (lane) => navigate({ to: 'lane', lane: lane.to }),
    onShowRest: onScope,
  }
  const choices: MenuChoice[] = [
    ...(scope.showLocal ? [machineChoice('local', lanesFor('local'), view)] : []),
    ...ids.map((id) => machineChoice(id, lanesFor(id), view)),
    {
      value: 'all',
      label: (
        <MachineScopeRow
          mark={scope.mark('all')}
          label="All machines"
          detail={activityText(scope.aggregate)}
        />
      ),
    },
    { value: 'add', label: <span className="text-accent">+ Add machine</span> },
  ]
  return (
    <ChoiceMenu
      value={scope.selected}
      label="Machine filter"
      onOpen={requestDirectory}
      escapeContainer
      expanded={expanded}
      onExpand={(id) => view.onToggle(id)}
      // Pinned below the scroll: an expanded machine pushes the list past a short
      // window's room, and these two rows are how you leave the machine you opened.
      pinned={['all', 'add']}
      triggerClassName="border-border bg-surface hover:border-border-strong text-text flex w-full min-w-0 cursor-pointer items-center gap-2 rounded-md border px-2.5 py-1.5 text-left text-base transition-colors pointer-coarse:min-h-11"
      header={
        <div className="text-text-tertiary flex justify-between px-3 py-2 text-xs">
          <span className="font-semibold uppercase tracking-wider">Machines</span>
          <span>
            {scope.listing ? 'Loading…' : `${ids.length + Number(scope.showLocal)} total`}
          </span>
        </div>
      }
      choices={choices}
      onChange={(id) => {
        if (id === 'add') {
          useMachinesStore.getState().show({ kind: 'list' })
          useMachinesStore.setState({ adding: true })
        } else onScope(id)
      }}
    >
      <MachineScopeRow
        detailTestId="machine-filter-state"
        mark={scope.mark(scope.selected)}
        label={scope.selected === 'all' ? 'All machines' : machineLabel(scope.selected)}
        detail={scope.detailFor(scope.selected)}
      />
    </ChoiceMenu>
  )
}
