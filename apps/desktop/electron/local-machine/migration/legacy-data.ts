import type { AppPrefs } from '@phosphor/shared/models'

/**
 * Whether Desktop holds in-app data a migration would move: the launch gate
 * asks before it treats a service that already owns lanes as having nothing
 * to merge (`LaunchFacts.legacyKeys`). Every source the plan imports counts,
 * not only the sidebar's recents, pins and last session.
 */

export interface LegacyDataPorts {
  readonly prefs: Pick<
    AppPrefs,
    | 'recentWorkspaces'
    | 'pinnedSessions'
    | 'lastSessionPath'
    | 'laneMarkers'
    | 'rewoundSessions'
    | 'seenSessions'
  >
  /** Claude accounts in Desktop's account prefs. */
  readonly claudeAccounts: number
  /** Desktop's lane archive holds at least one record. */
  readonly archives: () => boolean
  /** Desktop's routines database exists. */
  readonly routines: () => boolean
  /** Sandbox folders on disk. */
  readonly sandboxes: () => number
  /** Desktop's artifact library holds anything. */
  readonly artifacts: () => boolean
}

const any = (record: Readonly<Record<string, unknown>> | undefined) =>
  Object.keys(record ?? {}).length > 0

export function hasLegacyData(ports: LegacyDataPorts): boolean {
  const { prefs } = ports
  return (
    prefs.recentWorkspaces.length > 0 ||
    prefs.pinnedSessions.length > 0 ||
    !!prefs.lastSessionPath ||
    any(prefs.laneMarkers) ||
    any(prefs.rewoundSessions) ||
    any(prefs.seenSessions) ||
    ports.claudeAccounts > 0 ||
    ports.archives() ||
    ports.routines() ||
    ports.sandboxes() > 0 ||
    ports.artifacts()
  )
}
