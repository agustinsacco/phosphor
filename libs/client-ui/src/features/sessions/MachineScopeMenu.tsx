import clsx from 'clsx'
import { ChoiceMenu } from '@/components/ChoiceMenu'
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
 * are rows. Nothing told you the list went on.
 */
function MachineScopeRow({
  mark,
  label,
  detail,
  divider = false,
  detailTestId,
}: {
  /** The glyph and status dot that say which machine this is. */
  mark: React.ReactNode
  label: string
  detail: string
  /** Keep an action clear of the machines above it. */
  divider?: boolean
  /** Set on the closed control, whose state the sidebar's own tests read. */
  detailTestId?: string
}): React.JSX.Element {
  return (
    <span
      className={clsx(
        'flex min-w-0 items-center gap-1.5',
        divider && 'border-border border-t pt-2',
      )}
    >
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

/**
 * The sidebar's list of machines, handed to the anchor. `escapeContainer` is
 * what does it: the box then caps at the room left under the trigger, and
 * anchoring lifts it out of the sidebar so no ancestor clips it and flips it
 * above when the room below runs out. The arrow keys still reach the chooser's
 * own handler, because a portaled menu keeps its place in the React tree.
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
  const scope = useScopeRows(ids, activity)
  return (
    <ChoiceMenu
      value={scope.selected}
      label="Machine filter"
      onOpen={requestDirectory}
      escapeContainer
      triggerClassName="border-border bg-surface hover:border-border-strong text-text flex w-full min-w-0 cursor-pointer items-center gap-2 rounded-md border px-2.5 py-1.5 text-left text-base transition-colors pointer-coarse:min-h-11"
      header={
        <div className="text-text-tertiary flex justify-between px-3 py-2 text-xs">
          <span className="font-semibold uppercase tracking-wider">Machines</span>
          <span>
            {scope.listing ? 'Loading…' : `${ids.length + Number(scope.showLocal)} total`}
          </span>
        </div>
      }
      choices={[
        ...(scope.showLocal ? [{ value: 'local', label: scope.row('local') }] : []),
        ...ids.map((id) => ({ value: id, label: scope.row(id) })),
        {
          value: 'all',
          label: (
            <MachineScopeRow
              divider
              mark={scope.mark('all')}
              label="All machines"
              detail={activityText(scope.aggregate)}
            />
          ),
        },
        { value: 'add', label: <span className="text-accent">+ Add machine</span> },
      ]}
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
