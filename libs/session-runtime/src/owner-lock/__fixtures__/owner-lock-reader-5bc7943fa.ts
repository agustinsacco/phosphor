/**
 * Frozen copy of the owner-lock reader on main at 5bc7943fa, before records
 * carried `processStartTimeNs`. Desktop and the Host update separately, so this
 * reader meets records written by newer code. Never update it.
 */
import { isIsoTime } from '@phosphor/shared/control-api'

export interface OwnerLockRecord5bc7943fa {
  readonly version: 1
  readonly owner: 'desktop' | 'daemon'
  readonly pid: number
  readonly processStart: string | null
  readonly token: string
  readonly startedAt: string
  readonly program: string
}

const MAX_TEXT_LENGTH = 256
const boundedText = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= MAX_TEXT_LENGTH

export function parseOwnerLockRecord5bc7943fa(text: string): OwnerLockRecord5bc7943fa | null {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return null
  }
  if (typeof value !== 'object' || value === null) return null
  const v = value as Record<string, unknown>
  if (
    v.version !== 1 ||
    (v.owner !== 'desktop' && v.owner !== 'daemon') ||
    typeof v.pid !== 'number' ||
    !Number.isSafeInteger(v.pid) ||
    v.pid <= 0 ||
    v.pid > 2147483647 ||
    (v.processStart !== null && !boundedText(v.processStart)) ||
    typeof v.token !== 'string' ||
    !/^[0-9a-f]{64}$/.test(v.token) ||
    !isIsoTime(v.startedAt) ||
    !boundedText(v.program)
  )
    return null
  return {
    version: 1,
    owner: v.owner,
    pid: v.pid,
    processStart: v.processStart,
    token: v.token,
    startedAt: v.startedAt,
    program: v.program,
  }
}

export async function isOwnerLockHolderLive5bc7943fa(
  holder: OwnerLockRecord5bc7943fa,
  ports: { isAlive(pid: number): boolean; processStart(pid: number): Promise<string | null> },
): Promise<boolean> {
  if (!ports.isAlive(holder.pid)) return false
  if (!holder.processStart) return true
  const current = await ports.processStart(holder.pid)
  return current === null || current === holder.processStart
}
