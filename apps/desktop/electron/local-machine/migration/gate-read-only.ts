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

/** A dropped probe is tried again this many times, this far apart. */
const OWNERSHIP_RETRIES = 3
const OWNERSHIP_RETRY_MS = 1_500
/** The whole probe, retries included, before the first window opens: then no proof. */
const OWNERSHIP_BUDGET_MS = 10_000

interface ProbePorts extends OwnerKeyPorts {
  readonly ownershipRetryMs?: number
  readonly ownershipBudgetMs?: number
}

/** Whether Desktop's owner key opens the running service's owner socket. */
export async function ownerKeyOpens(ports: OwnerKeyPorts, quitting: AbortSignal): Promise<boolean> {
  const channel = ports.access && !quitting.aborted ? await ports.openChannel(ports.access) : null
  channel?.close()
  return !!channel
}

/** One probe: true or false when the service answered, null when the connection failed. */
async function ownsLock(ports: OwnerKeyPorts, stop: () => boolean): Promise<boolean | null> {
  const channel =
    ports.access && !stop() ? await ports.openChannel(ports.access).catch(() => null) : null
  if (!channel) return null
  try {
    // A channel that opened after the budget ran out is closed unused.
    return stop() ? null : (await channel.call('owner.index', {})).owning
  } catch {
    return null
  } finally {
    channel.close()
  }
}

/** Desktop's own service proves it holds the owner lock, retrying a dropped connection, within the budget. */
async function ownServiceHoldsLock(ports: ProbePorts, quitting: AbortSignal): Promise<boolean> {
  let expired = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<false>((resolve) => {
    timer = setTimeout(() => {
      expired = true
      resolve(false)
    }, ports.ownershipBudgetMs ?? OWNERSHIP_BUDGET_MS)
  })
  const stop = () => expired || quitting.aborted
  const probe = async (): Promise<boolean> => {
    for (let attempt = 0; ; attempt++) {
      const answer = await ownsLock(ports, stop)
      if (answer !== null) return answer && !expired
      if (attempt === OWNERSHIP_RETRIES || stop()) return false
      await new Promise((resolve) =>
        setTimeout(resolve, ports.ownershipRetryMs ?? OWNERSHIP_RETRY_MS),
      )
    }
  }
  try {
    return await Promise.race([probe(), deadline])
  } finally {
    clearTimeout(timer)
  }
}

/** `next` as read-only in-app, naming the lock holder unless Desktop's own service proves it holds it. */
export async function readOnlyStatus(
  ports: ProbePorts & { readonly lockHolder?: () => Promise<LockHolder | null> },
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
