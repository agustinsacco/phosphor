import type { LocalMachineStatus } from '@phosphor/shared/ipc'
import type { LocalDaemonAccess } from '../mode'
import type { OwnerChannel } from './owner-channel'

/**
 * The locked policy's read-only in-app state: a merge question is pending
 * while a service holds the owner lock. **Continue setup** can release only
 * Desktop's own service, so it is offered on proof alone: Desktop's owner key
 * opens that service and the service reports owning the lock itself
 * (`owner.index`'s `owning`, the Host's own pid check). Any other outcome
 * names the holder as another service.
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

/** A dropped probe is tried again this many times, this far apart (about 5 s in all). */
const OWNERSHIP_RETRIES = 3
const OWNERSHIP_RETRY_MS = 1_500

/** Whether Desktop's owner key opens the running service's owner socket. */
export async function ownerKeyOpens(ports: OwnerKeyPorts, quitting: AbortSignal): Promise<boolean> {
  const channel = ports.access && !quitting.aborted ? await ports.openChannel(ports.access) : null
  channel?.close()
  return !!channel
}

/** One probe: true or false when the service answered, null when the connection failed. */
async function ownsLock(ports: OwnerKeyPorts, quitting: AbortSignal): Promise<boolean | null> {
  const channel = ports.access && !quitting.aborted ? await ports.openChannel(ports.access) : null
  if (!channel) return null
  try {
    return (await channel.call('owner.index', {})).owning
  } catch {
    return null
  } finally {
    channel.close()
  }
}

/** Desktop's own service proves it holds the owner lock, retrying a dropped connection. */
async function ownServiceHoldsLock(
  ports: OwnerKeyPorts & { readonly ownershipRetryMs?: number },
  quitting: AbortSignal,
): Promise<boolean> {
  for (let attempt = 0; ; attempt++) {
    const answer = await ownsLock(ports, quitting)
    if (answer !== null) return answer
    if (attempt === OWNERSHIP_RETRIES || quitting.aborted) return false
    await new Promise((resolve) =>
      setTimeout(resolve, ports.ownershipRetryMs ?? OWNERSHIP_RETRY_MS),
    )
  }
}

/** `next` as read-only in-app, naming the lock holder unless Desktop's own service proves it holds it. */
export async function readOnlyStatus(
  ports: OwnerKeyPorts & {
    readonly lockHolder?: () => Promise<LockHolder | null>
    readonly ownershipRetryMs?: number
  },
  quitting: AbortSignal,
  next: LocalMachineStatus,
): Promise<LocalMachineStatus> {
  const status: LocalMachineStatus = { ...next, mode: 'in-app', readOnly: true }
  if (await ownServiceHoldsLock(ports, quitting)) return status
  const holder = await (ports.lockHolder?.() ?? Promise.resolve(null)).catch(() => null)
  return {
    ...status,
    otherService: holder
      ? { pid: holder.pid, ...(holder.program ? { role: holder.program } : {}) }
      : {},
  }
}
