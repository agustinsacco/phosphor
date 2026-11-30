import { orderedHostIds, localServiceId } from '@/stores/localServiceScope'
import { isUnseen } from './unseen'
import { useMemo } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { PhosphorLoader } from '@/components/PhosphorLoader'
import { useMachinesStore } from '@/stores/machines'
import { useRemoteLanesStore, machineLabel } from '@/stores/remoteLanes'
import { useSessionsStore } from '@/stores/sessions'
import { useChatStore } from '@/stores/chat'
import { useExtensionUiStore } from '@/stores/extensionUi'
import {
  activityText,
  MachineDot,
  MachineGlyph,
  machineStateText,
  otherMachineActivity,
  remoteActivity,
  type MachineActivity,
} from './machineIdentity'
import { MachineScopeMenu, type MachineScopeChange } from './MachineScopeMenu'

export function MachineLabelLine({ id }: { id: string }): React.JSX.Element {
  const host = useRemoteLanesStore((s) => s.hosts[id])
  const machine = useMachinesStore((s) => s.machines.find((m) => m.id === id))
  const now = useMachinesStore((s) => s.nowMs)
  const loading = useRemoteLanesStore((s) => s.snapshotStatus === 'loading')
  return (
    <div className="border-border mt-4 border-t px-2 pt-3">
      <div className="text-text-secondary flex items-center gap-2 text-sm font-medium">
        <MachineGlyph local={id === 'local' || !!host?.local} />
        <span className="min-w-0 flex-1 truncate">{machineLabel(id)}</span>
        <MachineDot state={id === 'local' ? 'ready' : host?.state} />
      </div>
      <div className="text-text-tertiary mt-1 text-xs">
        {id === 'local' ? <LocalActivityText /> : machineStateText(host, machine, now, loading)}
      </div>
    </div>
  )
}

function LocalActivityText(): React.JSX.Element {
  return <>{activityText(useLocalMachineActivity())}</>
}

function useLocalMachineActivity(): MachineActivity {
  const live = useSessionsStore((s) => s.live)
  const disk = useSessionsStore((s) => s.disk)
  const seen = useSessionsStore((s) => s.seenSessions)
  const unread = useSessionsStore((s) => s.unread)
  const newPaths = useMemo(
    () =>
      new Set(
        Object.values(disk)
          .flat()
          .filter((meta) => isUnseen(seen, meta.path, meta.lastActivityAt))
          .map((meta) => meta.path),
      ),
    [disk, seen],
  )
  const newCount = useMemo(() => {
    const paths = new Set(newPaths)
    for (const [id, count] of Object.entries(unread)) {
      if (count && live[id]?.target?.kind !== 'remote') paths.add(live[id]?.diskPath ?? id)
    }
    return paths.size
  }, [newPaths, unread, live])
  const localIds = useMemo(
    () =>
      Object.values(live)
        .filter((entry) => entry.target?.kind !== 'remote')
        .map((entry) => entry.phosphorId),
    [live],
  )
  const dialogIds = useExtensionUiStore(
    useShallow((s) => localIds.filter((id) => s.dialogs.some((d) => d.sessionId === id))),
  )
  const [running, needsYou] = useChatStore(
    useShallow(
      (s) =>
        [
          localIds.filter((id) => s.sessions[id]?.isStreaming === true).length,
          localIds.filter((id) => !!s.sessions[id]?.error || dialogIds.includes(id)).length,
        ] as const,
    ),
  )
  return { running, new: newCount, needsYou }
}
const setFilter: MachineScopeChange = (scope) => useRemoteLanesStore.getState().setFilter(scope)

/**
 * The only machine-scope control. It shows `useRemoteLanesStore.filter`;
 * `onScope` lets a shell keep the scope elsewhere (the browser's URL) and
 * project it back into the filter.
 */
export function MachineSwitcher({
  onScope = setFilter,
}: {
  onScope?: MachineScopeChange
}): React.JSX.Element | null {
  const enabled = useMachinesStore((s) => s.remoteEnabled)
  return enabled ? <EnabledMachineSwitcher onScope={onScope} /> : null
}

/** Activity per machine, local included, keyed like the filter. */
function useMachineActivity(): { ids: string[]; activity: Record<string, MachineActivity> } {
  const machines = useMachinesStore((s) => s.machines)
  const hosts = useRemoteLanesStore((s) => s.hosts)
  const local = useLocalMachineActivity()
  const ids = orderedHostIds(
    machines.map((m) => m.id),
    hosts,
  )
  return {
    ids,
    activity: {
      ...(localServiceId(hosts) ? {} : { local }),
      ...Object.fromEntries(ids.map((id) => [id, remoteActivity(hosts[id])])),
    },
  }
}

/**
 * What is happening on the machines the sidebar is NOT showing. It sits on the
 * Machines nav row, not on the scope control: there it read as the selected
 * machine's own counts. Visible text, not a hover-only hint, so it reads the
 * same on a touch screen.
 */
export function OtherMachinesActivity(): React.JSX.Element | null {
  const enabled = useMachinesStore((s) => s.remoteEnabled)
  return enabled ? <EnabledOtherMachinesActivity /> : null
}

function EnabledOtherMachinesActivity(): React.JSX.Element | null {
  const selected = useRemoteLanesStore((s) => s.filter)
  const others = otherMachineActivity(useMachineActivity().activity, selected)
  if (!others.running && !others.new && !others.needsYou) return null
  return (
    <span
      aria-label="Activity on other machines"
      data-tooltip={`Other machines: ${[others.running && `${others.running} running`, others.new && `${others.new} new`, others.needsYou && `${others.needsYou} need you`].filter(Boolean).join(' · ')}`}
      className="ml-auto flex shrink-0 items-center gap-2 text-xs tabular-nums"
    >
      {!!others.running && (
        <span
          aria-label={`${others.running} running`}
          className="text-accent flex items-center gap-1"
        >
          <PhosphorLoader size={12} decorative />
          {others.running}
        </span>
      )}
      {!!others.new && (
        <span
          aria-label={`${others.new} new`}
          className="bg-accent-soft text-accent rounded px-1 py-px"
        >
          {others.new} new
        </span>
      )}
      {!!others.needsYou && (
        <span
          className="text-warning flex items-center gap-1"
          aria-label={`${others.needsYou} need you`}
        >
          <span className="bg-warning size-1.5 rounded-full" />
          {others.needsYou}
        </span>
      )}
    </span>
  )
}

/**
 * The sidebar's lane scope: which machine's lanes the list below shows. It is
 * a picker, not a page link, so it must not look like the nav rows above it —
 * a divider and a "Lanes on" caption above a bordered field.
 */
function EnabledMachineSwitcher({ onScope }: { onScope: MachineScopeChange }): React.JSX.Element {
  const { ids, activity } = useMachineActivity()
  return (
    <div className="border-border mx-2 mb-1 mt-0.5 shrink-0 border-t pt-2.5">
      <div
        aria-hidden="true"
        className="text-text-tertiary px-1 pb-1 text-xs font-medium uppercase tracking-wider"
      >
        Lanes on
      </div>
      <MachineScopeMenu ids={ids} activity={activity} onScope={onScope} />
    </div>
  )
}
