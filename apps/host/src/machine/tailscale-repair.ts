import { lstatSync, unlinkSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { HOST_SIDECARS } from '@phosphor/shared/host-local'
import { errnoIs } from '@phosphor/session-runtime/fs-safety'
import { readSidecar, writeSidecar } from '../config/sidecar'
import type { TailscaleInspection } from './tailscale'

/** The first wait after a failed repair; each further failure doubles it up to the cap. */
export const ROUTE_REPAIR_FIRST_RETRY_MS = 5 * 60_000
export const ROUTE_REPAIR_MAX_RETRY_MS = 60 * 60_000

const markerFolder = (configPath: string) => dirname(resolve(configPath))

/** False while `phosphor tailscale disable` holds repair back; an unreadable marker holds it back too. */
export function routeRepairAllowed(configPath: string, uid: number | undefined): boolean {
  const folder = markerFolder(configPath)
  try {
    lstatSync(join(folder, HOST_SIDECARS.tailscaleOff))
  } catch (error) {
    if (errnoIs(error, 'ENOENT')) return true
  }
  return readSidecar(folder, HOST_SIDECARS.tailscaleOff, () => null, { uid }).state === 'missing'
}

/** Records a local service's deliberate disable, atomically and owner-only. */
export function holdRouteRepair(configPath: string, uid: number | undefined): void {
  writeSidecar(
    markerFolder(configPath),
    HOST_SIDECARS.tailscaleOff,
    { version: 1 },
    {
      uid,
      known: [],
    },
  )
}

/** An enable lifts a recorded disable. */
export function releaseRouteRepair(configPath: string): void {
  try {
    unlinkSync(join(markerFolder(configPath), HOST_SIDECARS.tailscaleOff))
  } catch (error) {
    if (!errnoIs(error, 'ENOENT')) throw error
  }
}

export interface RouteRepairPorts {
  allowed(): boolean
  /** `phosphor tailscale enable`, with its refusal and readback rules. */
  enable(): Promise<{ exitCode: number }>
  now(): number
  log(event: string, fields: Record<string, unknown>): void
}

/**
 * Adds the Host's own Serve route back when Tailscale runs, the machine has a
 * certified name and the route is absent. Any other route is never touched.
 * Resolves true when the route changed.
 */
export function createRouteRepair(ports: RouteRepairPorts) {
  let notBefore = -Infinity
  let delay = ROUTE_REPAIR_FIRST_RETRY_MS
  return async (found: TailscaleInspection): Promise<boolean> => {
    if (found.state !== 'absent' || found.readiness !== 'ok') return false
    if (found.name === null || found.executable === null) return false
    if (ports.now() < notBefore || !ports.allowed()) return false
    const exitCode = await ports.enable().then(
      (outcome) => outcome.exitCode,
      () => null,
    )
    const enabled = exitCode === 0
    ports.log('tailscale.repair', { outcome: enabled ? 'enabled' : 'failed', exitCode })
    if (enabled) {
      notBefore = -Infinity
      delay = ROUTE_REPAIR_FIRST_RETRY_MS
    } else {
      notBefore = ports.now() + delay
      delay = Math.min(delay * 2, ROUTE_REPAIR_MAX_RETRY_MS)
    }
    return enabled
  }
}
