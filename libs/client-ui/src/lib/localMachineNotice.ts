import type { LocalMachineLimits, LocalMachineStatus } from '@phosphor/shared/ipc'

/**
 * The words for This Mac's move notices, shared by the Settings card and the
 * home screen so both say the same thing: a locked Mac (packaged builds) and
 * a Mac over the service's limits, which keeps running in-app.
 */

export const LOCKED_HEADLINE =
  'This Mac’s lanes are moving to the Phosphor service. Until they do, they don’t run in Desktop; other machines still work.'

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

export function waitingLanesLine(status: LocalMachineStatus): string | null {
  const waiting = status.blocked?.waitingLanes
  if (!waiting) return null
  return `${plural(waiting, 'lane is', 'lanes are')} waiting to move. Nothing was deleted.`
}

/** The locked reason in one line, when it is not an action the card offers itself. */
export function lockedReasonLine(status: LocalMachineStatus): string | null {
  switch (status.blocked?.reason) {
    case 'consent':
      return 'Another Phosphor service already runs lanes on this Mac. Continue setup in Settings → Advanced.'
    case 'unsupported':
      return 'The Phosphor service isn’t available for this computer yet.'
    case 'failed':
      return 'Couldn’t move this Mac’s lanes to the Phosphor service.'
    case 'setup':
      return 'Setting up the Phosphor service…'
    default:
      return null
  }
}

/** Over the limits: the counts, the limits, what to remove, and when the move happens. */
export function limitsLines(limits: LocalMachineLimits): string[] {
  const folders = limits.folders - limits.maxFolders
  const lanes = limits.lanes - limits.maxLanes
  return [
    `This Mac has ${plural(limits.folders, 'folder', 'folders')} and ${plural(limits.lanes, 'lane', 'lanes')}; the Phosphor service takes at most ${limits.maxFolders} folders and ${limits.maxLanes} lanes.`,
    ...(folders > 0
      ? [`Remove at least ${plural(folders, 'folder', 'folders')} from the sidebar.`]
      : []),
    ...(lanes > 0 ? [`Archive or delete at least ${plural(lanes, 'lane', 'lanes')}.`] : []),
    'Until then this Mac keeps running its lanes in Desktop. Once it is under the limits, its lanes move to the service the next time Phosphor starts.',
  ]
}
