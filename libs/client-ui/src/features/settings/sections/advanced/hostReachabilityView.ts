import { machineStatus, type MachineView } from '@shared/control-api'
import type { HostConnectionView } from '@shared/ipc'
import { otherDeviceReachability, type Reachability } from '@/features/machines/machineReachability'

export interface HostReachabilityInput {
  machine: MachineView | undefined
  connection: Pick<HostConnectionView, 'state' | 'local'> | undefined
  /** This client holds the configuration grant (`machine.configure`). */
  allowed: boolean
  /** Already corrected by the control plane's clock offset. */
  now: number
}

export interface HostReachabilityView {
  reach: Reachability
  /** `machine.reach` can publish the route: shown instead of a command to run there. */
  canMakeReachable: boolean
}

const LINUX_OPERATOR = 'sudo tailscale set --operator=$USER'

/**
 * Whether other devices reach a machine this client already reaches. Until
 * then the Host gate explains the link, so this says nothing.
 */
export function hostReachability(input: HostReachabilityInput): HostReachabilityView | null {
  const { machine, connection, allowed, now } = input
  if (!machine || connection?.state !== 'ready') return null
  const reach = otherDeviceReachability(machine, now)
  const tailscale = machine.readiness?.tailscale
  const canMakeReachable =
    !reach.ok &&
    allowed &&
    machine.endpoint === null &&
    tailscale !== 'missing' &&
    tailscale !== 'stopped' &&
    machineStatus(machine, now) !== 'down'
  if (!reach.command || !(canMakeReachable || connection.local)) return { reach, canMakeReachable }
  // Linux still needs setup's one-time operator setting before the action can publish.
  if (machine.platform === 'linux' && reach.short === 'Not reachable yet')
    return { reach: { ...reach, command: LINUX_OPERATOR }, canMakeReachable }
  // This Mac's service has no `phosphor` command to type; its fix is the action or Tailscale.
  return {
    reach: { ...reach, command: undefined, detail: withoutCommand(reach.detail) },
    canMakeReachable,
  }
}

/** The Hosts' sentence without its lead-in to a command that is not shown. */
function withoutCommand(detail: string): string {
  return detail
    .replace(/,? then run:$/, '.')
    .replace(/\s*On [^.]+ run:$/, '')
    .replace(/:$/, '.')
}
