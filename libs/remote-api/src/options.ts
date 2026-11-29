import type { HostsSnapshot, PhosphorApi } from '@phosphor/shared/ipc'
import type { ControlEvents, RemoteControl } from './control-port'
import type { HostPorts } from './hosts'
import type { PreferenceStorage } from './preferences'
import type { ApprovalPort, DeviceEffects, HashPort, IdentityCrypto, NotifySink } from './ports'

export interface RemoteApiOptions {
  /** The factory must not publish until it has returned. */
  control(events: ControlEvents): RemoteControl
  platform: PhosphorApi['platform']
  socket: NonNullable<HostPorts['socket']>
  identity: IdentityCrypto
  hash?: HashPort
  storage?: PreferenceStorage
  checkGrant?: HostPorts['checkGrant']
  effects: DeviceEffects
  notifications: NotifySink
  approvals?: ApprovalPort
  ownerChanged?(): void
  onInvalidate?(owner: string | null): void
  onHostsChanged?(): void
  hostView?: { project(view: HostsSnapshot): HostsSnapshot }
  broadcastLogout?(): void
}
