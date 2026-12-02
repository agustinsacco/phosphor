import { Spinner } from '@/components/icons'
import { useRemoteLaneSession } from '@/features/sessions/useRemoteLaneActions'
import { useNavigation } from '@/navigation/Navigation'
import { locationMachine } from '@/navigation/location'
import { useMachinesStore } from '@/stores/machines'
import { connectingTo, hostReconnecting, useRemoteLanesStore } from '@/stores/remoteLanes'
import type { HostsSnapshot } from '@shared/ipc'

/**
 * What the status says for the Hosts in view, naming the machine when there is one: null while
 * none of them is on its way back.
 */
function waitingFor(hosts: HostsSnapshot, scope: string | undefined): string | null {
  const waiting = Object.entries(hosts).filter(
    ([id, host]) => (!scope || id === scope) && hostReconnecting(host.state),
  )
  if (waiting.length === 1) return connectingTo(waiting[0]![0], waiting[0]![1].state)
  if (!waiting.length) return null
  const again = waiting.some(([, host]) => host.state === 'reconnecting')
  return `${again ? 'Reconnecting' : 'Connecting'} to ${waiting.length} machines…`
}

/**
 * The compact shell's one reconnect status: a slim pill under the header while a Host in view
 * connects or reconnects (a phone that slept, a PWA after sleep), gone once it is back. What the
 * screen showed stays meanwhile, its Host actions held (a locked composer, rows that wait). A lane
 * not open yet and the start page say it in their own waiting screens instead.
 */
export function CompactReconnecting(): React.JSX.Element | null {
  const { location } = useNavigation()
  const lane = location.to === 'lane' && 'hostId' in location.lane ? location.lane : undefined
  const session = useRemoteLaneSession(lane?.hostId ?? '', lane?.laneId ?? '')
  const scope = lane?.hostId ?? locationMachine(location)
  useMachinesStore((s) => s.machines)
  const text = useRemoteLanesStore((s) => waitingFor(s.hosts, scope))
  if (!text || location.to === 'new' || (lane && !session)) return null
  return (
    <p role="status" data-testid="compact-reconnecting" className="compact-reconnecting">
      <Spinner />
      <span>{text}</span>
    </p>
  )
}
