import { HOST_LIMITS } from '@phosphor/shared/host-protocol'
import type { LocalMachineBlock, LocalMachineStatus, LocalRuntimeMode } from '@phosphor/shared/ipc'
import type { LocalDaemonAccess } from '../mode'
import type { OwnerChannel } from './owner-channel'
import { MIGRATION_BUDGET_MS } from './runner'
import { hasLocalServiceFeatures } from './service-record'

/**
 * The locked policy (packaged builds): This Mac is locked only for blockers
 * the lock screen itself can clear. Retry clears a service that is not set up
 * yet (install, network, service manager, keyring); the consent button clears
 * another service that owns lanes. Everything that needs the user to change
 * data (a refusal, a failed move, the limits) keeps in-app with a notice, and
 * Pure but for the ports.
 */

export interface LockPorts {
  readonly access: LocalDaemonAccess | null
  /** Transcripts in Desktop's folders waiting to move; the locked status shows the count. */
  readonly waitingLanes?: () => number
  /** Folders and lanes the move would take, from the scan alone; no service needed. */
  readonly inventory?: (signal: AbortSignal) => Promise<{ folders: number; lanes: number }>
  /** The move's time budget; an inventory past it keeps This Mac in-app, never locked. */
  readonly budgetMs?: number
}

const OVER_BUDGET: LocalMachineStatus = {
  mode: 'in-app',
  migration: 'failed',
  failure: { step: 'plan', code: 'budget' },
  refusal: { code: 'budget' },
}

/**
 * The inventory's counts, null when it failed, or 'budget' when it ran out of
 * time. On 'budget' the scan's signal aborts and anything it returns later is
 * dropped: an expired scan never decides or publishes.
 */
async function boundedInventory(ports: LockPorts) {
  if (!ports.inventory) return null
  const expiry = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const over = new Promise<'budget'>((resolve) => {
    timer = setTimeout(() => {
      expiry.abort('budget')
      resolve('budget')
    }, ports.budgetMs ?? MIGRATION_BUDGET_MS)
    timer.unref?.()
  })
  const counts = ports.inventory(expiry.signal).then(
    (value) => (expiry.signal.aborted ? ('budget' as const) : value),
    () => (expiry.signal.aborted ? ('budget' as const) : null),
  )
  return Promise.race([counts, over]).finally(() => clearTimeout(timer))
}

/** Whether an in-app outcome locks This Mac: setup or consent, nothing the user must fix in-app. */
export function locksThisMac(status: LocalMachineStatus): boolean {
  if (status.migration === 'consent-needed') return true
  return (status.migration === 'not-needed' || status.migration === 'waiting') && !status.notice
}

/** Over the service's limits, from the scan alone: in-app, so archiving and removing work. */
export function overLimits(counts: { folders: number; lanes: number }) {
  if (counts.folders <= HOST_LIMITS.repositoriesPerHost && counts.lanes <= HOST_LIMITS.lanesPerHost)
    return null
  return {
    ...counts,
    maxFolders: HOST_LIMITS.repositoriesPerHost,
    maxLanes: HOST_LIMITS.lanesPerHost,
  }
}

/** What a lockable in-app outcome becomes: locked, or in-app when the scan is over the limits. */
export async function holdThisMac(
  ports: LockPorts,
  next: LocalMachineStatus,
): Promise<{ mode: LocalRuntimeMode; status: LocalMachineStatus }> {
  if (next.migration !== 'consent-needed') {
    const counts = await boundedInventory(ports)
    if (counts === 'budget') return { mode: 'in-app', status: OVER_BUDGET }
    const limits = counts && overLimits(counts)
    if (limits)
      return {
        mode: 'in-app',
        status: {
          mode: 'in-app',
          migration: 'failed',
          failure: { step: 'plan', code: 'limits' },
          notice: 'limits',
          limits,
        },
      }
  }
  const waitingLanes = ports.waitingLanes?.()
  const reason: LocalMachineBlock['reason'] =
    next.migration === 'consent-needed' ? 'consent' : ports.access ? 'setup' : 'unsupported'
  return {
    mode: 'daemon',
    status: {
      ...next,
      mode: 'daemon',
      service: 'down',
      blocked: { reason, ...(waitingLanes === undefined ? {} : { waitingLanes }) },
    },
  }
}

interface RetryPorts {
  readonly access: LocalDaemonAccess | null
  readonly openChannel: (access: LocalDaemonAccess) => Promise<OwnerChannel | null>
  readonly recordedFeatures: () => readonly string[] | null
  readonly recordService?: (installed: { version: string; machineId: string }) => void
}

/**
 * Locked Retry, from local facts alone: a service that answers in standby
 * with both features means the pre-window gate can move This Mac now
 * (`relaunch`); otherwise the service setup runs again (`setup`).
 */
export async function lockedRetry(ports: RetryPorts): Promise<'relaunch' | 'setup'> {
  const { access } = ports
  const channel = access ? await ports.openChannel(access) : null
  if (!channel) return 'setup'
  try {
    const local = await channel.call('machine.local', undefined)
    const lock = local.ownerLock
    const standby = lock?.standby === true && lock.holder !== 'daemon'
    if (!standby || !hasLocalServiceFeatures(local.features)) return 'setup'
    // The next launch moves This Mac only with the install record; write it from what the
    // authenticated service says, or the relaunch would land on the same lock.
    if (!hasLocalServiceFeatures(ports.recordedFeatures() ?? undefined)) {
      if (!ports.recordService) return 'setup'
      ports.recordService({ version: local.hostVersion, machineId: local.machineId })
    }
    return 'relaunch'
  } catch {
    return 'setup'
  } finally {
    channel.close()
  }
}
