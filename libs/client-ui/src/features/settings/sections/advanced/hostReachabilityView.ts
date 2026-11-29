import type { MachineView } from '@shared/control-api'
import { localMachineLabel } from '@/lib/localMachine'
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
  // Whenever the address is absent: a refusal (Tailscale stopped, Linux operator) says why.
  const canMakeReachable = allowed && machine.endpoint === null
  if (!reach.command || !(canMakeReachable || connection.local)) return { reach, canMakeReachable }
  // A local connection is this computer: one line, then the action.
  const detail =
    connection.local && reach.short === 'Not reachable yet'
      ? `Your other devices can’t reach ${localMachineLabel(machine.platform).replace(/^This/, 'this')} yet.`
      : withoutCommand(reach.detail)
  // Linux still needs setup's one-time operator setting before the action can publish.
  if (machine.platform === 'linux' && reach.short === 'Not reachable yet')
    return {
      reach: { ...reach, command: LINUX_OPERATOR, ...(connection.local ? { detail } : {}) },
      canMakeReachable,
    }
  // This Mac's service has no `phosphor` command to type; its fix is the action or Tailscale.
  return {
    reach: { ...reach, command: undefined, detail },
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
