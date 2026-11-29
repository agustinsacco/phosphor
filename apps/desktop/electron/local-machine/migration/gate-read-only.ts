import type { LocalMachineStatus } from '@phosphor/shared/ipc'
import type { LocalDaemonAccess } from '../mode'
import type { OwnerChannel } from './owner-channel'

/**
 * The locked policy's read-only in-app state: a merge question is pending
 * while a service holds the owner lock. **Continue setup** can release only a
 * service Desktop's owner key opens, so the status names any other holder.
 */

export interface OwnerKeyPorts {
  readonly access: LocalDaemonAccess | null
  readonly openChannel: (access: LocalDaemonAccess) => Promise<OwnerChannel | null>
}

/** The owner lock's holder as its record names it. */
export interface LockHolder {
  readonly pid: number
  readonly program: string
}

/**
 * Whether Desktop's owner key opens the running service's owner socket. With
 * `holdsLock`, also whether that service holds the owner lock itself: Desktop's
 * own paired service runs the lanes, not a service it cannot reach.
 */
export async function ownerKeyOpens(
  ports: OwnerKeyPorts,
  quitting: AbortSignal,
  holdsLock = false,
): Promise<boolean> {
  const channel = ports.access && !quitting.aborted ? await ports.openChannel(ports.access) : null
  if (!channel) return false
  try {
    if (!holdsLock) return true
    const local = await channel.call('machine.local', undefined)
    return local.ownerLock?.holder === 'daemon'
  } catch {
    return false
  } finally {
    channel.close()
  }
}

/** `next` as read-only in-app, naming the lock holder when Desktop's own service is not it. */
export async function readOnlyStatus(
  ports: OwnerKeyPorts & { readonly lockHolder?: () => Promise<LockHolder | null> },
  quitting: AbortSignal,
  next: LocalMachineStatus,
): Promise<LocalMachineStatus> {
  const status: LocalMachineStatus = { ...next, mode: 'in-app', readOnly: true }
  if (await ownerKeyOpens(ports, quitting, true)) return status
  const holder = await (ports.lockHolder?.() ?? Promise.resolve(null)).catch(() => null)
  if (!holder) return status
  return {
    ...status,
    otherService: { pid: holder.pid, ...(holder.program ? { role: holder.program } : {}) },
  }
}
