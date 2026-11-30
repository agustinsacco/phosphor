import { MachinesIcon } from '@/components/icons'
import { machineReachability } from '@/features/machines/machineReachability'
import type { MachineView } from '@shared/control-api'
import { hostReconnecting } from '@/stores/remoteLanes'
import type { HostConnectionView } from '@shared/ipc'

/**
 * How a machine is marked and described wherever the UI lists machines: the
 * sidebar's lane scope, its nav badge, the pickers in the new-lane form and the
 * phone's scope chips. Words, not colour, because a dot alone says nothing to a
 * screen reader or a colour-blind eye.
 */

export interface MachineActivity {
  running: number
  new: number
  needsYou: number
}
const emptyActivity = (): MachineActivity => ({ running: 0, new: 0, needsYou: 0 })
export function remoteActivity(host?: HostConnectionView): MachineActivity {
  const counts = emptyActivity()
  for (const lane of host?.lanes ?? []) {
    counts.running += Number(lane.activity === 'working')
    counts.new += Number(lane.attention > lane.read)
    counts.needsYou += Number(lane.activity === 'needs-input' || lane.activity === 'failed')
  }
  return counts
}
export function otherMachineActivity(
  activity: Record<string, MachineActivity>,
  selected: string,
): MachineActivity {
  const total = emptyActivity()
  if (selected === 'all') return total
  for (const [id, counts] of Object.entries(activity)) {
    if (id === selected) continue
    total.running += counts.running
    total.new += counts.new
    total.needsYou += counts.needsYou
  }
  return total
}
export function MachineGlyph({ local = false }: { local?: boolean }): React.JSX.Element {
  return local ? (
    <svg
      width="15"
      height="15"
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <rect x="3" y="2" width="10" height="8" rx="1" stroke="currentColor" />
      <path d="M1 12h14l-1 2H2l-1-2Z" stroke="currentColor" />
    </svg>
  ) : (
    <MachinesIcon size={15} />
  )
}
export function MachineDot({ state }: { state?: HostConnectionView['state'] }): React.JSX.Element {
  return (
    <span
      aria-hidden="true"
      className={`size-2 shrink-0 rounded-full ${state === 'ready' ? 'bg-success' : state === 'connecting' || state === 'reconnecting' ? 'bg-warning animate-pulse' : !state || state === 'no-address' ? 'bg-info' : 'bg-text-tertiary'}`}
    />
  )
}
export function activityText(counts: MachineActivity): string {
  return (
    [
      counts.running && `${counts.running} running`,
      counts.new && `${counts.new} new`,
      counts.needsYou && `${counts.needsYou} needs you`,
    ]
      .filter(Boolean)
      .join(' · ') || 'Idle'
  )
}
/** A Host on its way (or not yet in the first snapshot) is connecting, not unreachable. */
export function machineStateText(
  host: HostConnectionView | undefined,
  machine: MachineView | undefined,
  now: number,
  loading: boolean,
): string {
  return host?.state === 'ready'
    ? activityText(remoteActivity(host))
    : (host ? hostReconnecting(host.state) : loading)
      ? 'Connecting…'
      : machine
        ? machineReachability(machine, host?.state, now || Date.now()).short
        : 'Not reachable yet'
}
