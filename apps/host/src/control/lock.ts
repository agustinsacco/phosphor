import { mkdir, realpath } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { errnoIs } from '@phosphor/session-runtime/fs-safety'
import { publishLinkLock } from '@phosphor/session-runtime/owner-lock/link-lock'
import { readProcessStart } from '@phosphor/session-runtime/owner-lock/process-start'
import { checkIdentityDirectory, identityDirectory, IdentityFailure } from './identity'
import {
  identityLinkLock,
  releaseIdentityLock,
  type LockPorts,
  type LockState,
} from './lock-recovery'

export { LockBusy, type LockPorts } from './lock-recovery'

const defaultPorts: LockPorts = {
  pid: process.pid,
  isAlive(pid) {
    try {
      process.kill(pid, 0)
      return true
    } catch (error) {
      if (error instanceof Error && errnoIs(error, 'EPERM')) return true
      if (error instanceof Error && errnoIs(error, 'ESRCH')) return false
      throw new IdentityFailure('Could not check the identity lock.')
    }
  },
  processStart: (pid) => readProcessStart(pid),
}

export async function acquireIdentityLock(
  directory: string,
  uid: number | undefined,
  ports: LockPorts = defaultPorts,
  name: '.lock' | '.run-lock' | '.tailscale-lock' = '.lock',
): Promise<() => Promise<void>> {
  await mkdir(directory, { recursive: true, mode: 0o700 })
  await checkIdentityDirectory(directory, uid)
  const path = join(directory, name)
  const gatePath = join(directory, `${name}-recovery`)
  const token = randomBytes(32).toString('hex')
  const temp = join(directory, `${name}.${token}.tmp`)
  const state: LockState = { path, gatePath, token, name, directory, uid, ports }
  const start = await ports.processStart?.(ports.pid)
  const processStart = start && start.length <= 256 ? start : undefined
  await publishLinkLock(
    identityLinkLock(state),
    temp,
    JSON.stringify({
      pid: ports.pid,
      token,
      startedAt: new Date().toISOString(),
      ...(processStart ? { processStart } : {}),
    }) + '\n',
  )
  return () => releaseIdentityLock(state)
}

/**
 * One Tailscale change at a time per Serve target: `phosphor tailscale`, setup
 * and `machine.reach` inspect and write under it. Keyed by the config's real
 * folder, so a symlinked `--config` shares the lock. A holder whose process is
 * gone is reclaimed, as for the identity lock.
 */
export async function acquireTailscaleLock(
  configPath: string,
  uid: number | undefined,
  ports?: LockPorts,
) {
  const real = await realpath(configPath).catch(() => configPath)
  return acquireIdentityLock(identityDirectory(real), uid, ports, '.tailscale-lock')
}
