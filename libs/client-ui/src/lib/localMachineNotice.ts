import type {
  LocalMachineLimits,
  LocalMachineRefusal,
  LocalMachineStatus,
} from '@phosphor/shared/ipc'
import { localMachineLabel, localMachineName } from './localMachine'

/**
 * The words for This Mac's move notices, shared by the Settings card and the
 * home screen so both say the same thing: a locked Mac (packaged builds) and
 * a Mac over the service's limits, which keeps running in-app. Each names the
 * machine in its platform's word (`localMachineLabel`), never "Mac" on Linux.
 */

export const lockedHeadline = (): string =>
  `${localMachineLabel()}’s lanes are moving to the Phosphor service. Until they do, they don’t run in Desktop; other machines still work.`

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

export function waitingLanesLine(status: LocalMachineStatus): string | null {
  const waiting = status.blocked?.waitingLanes
  if (!waiting) return null
  return `${plural(waiting, 'lane is', 'lanes are')} waiting to move. Nothing was deleted.`
}

/** In-app while another service runs lanes: the choice is the user's, in Settings. */
export const consentLine = (): string =>
  `Another Phosphor service already runs lanes on ${localMachineName()}. Continue setup in Settings → Advanced to move ${localMachineName()}’s lanes to it.`

/** Read-only, with a lock holder Desktop cannot release: who it is, when known, and what to do. */
export function otherServiceLine(other: NonNullable<LocalMachineStatus['otherService']>): string {
  const named = [
    ...(other.pid !== undefined ? [`pid ${other.pid}`] : []),
    ...(other.role ? [other.role] : []),
  ].join(', ')
  return `Another Phosphor service${named ? ` (${named})` : ''} runs ${localMachineName()}’s lanes, and Phosphor can’t reach it. Add it as a machine or stop it, then restart Phosphor.`
}

/** The locked reason in one line, when it is not an action the card offers itself. */
export function lockedReasonLine(status: LocalMachineStatus): string | null {
  switch (status.blocked?.reason) {
    case 'unsupported':
      return 'The Phosphor service isn’t available for this computer yet.'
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
    `${localMachineLabel()} has ${plural(limits.folders, 'folder', 'folders')} and ${plural(limits.lanes, 'lane', 'lanes')}; the Phosphor service takes at most ${limits.maxFolders} folders and ${limits.maxLanes} lanes.`,
    ...(folders > 0
      ? [`Remove at least ${plural(folders, 'folder', 'folders')} from the sidebar.`]
      : []),
    ...(lanes > 0 ? [`Archive or delete at least ${plural(lanes, 'lane', 'lanes')}.`] : []),
    `Until then ${localMachineName()} keeps running its lanes in Desktop. Once it is under the limits, its lanes move to the service the next time Phosphor starts.`,
  ]
}

const named = (refusal: LocalMachineRefusal) =>
  refusal.items?.length ? `: ${refusal.items.join(', ')}` : ''

/** What one refusal needs the user to change, in a sentence or two. */
export function refusalCause(refusal: LocalMachineRefusal): string {
  const { code } = refusal
  if (code === 'folder-spellings')
    return `The sidebar lists the same folder under more than one name${named(refusal)}. Remove the extra name from the sidebar.`
  if (code === 'routine-folder')
    return `A routine uses a folder that can’t move${named(refusal)}. Edit the routine to use a folder that exists.`
  if (code === 'incomplete-sessions')
    return `Phosphor couldn’t read ${plural(refusal.count ?? 0, 'session folder or transcript', 'session folders or transcripts')}${named(refusal)}. Check that you can read them.`
  if (code === 'incomplete-worktrees')
    return `Phosphor couldn’t list the worktrees of ${plural(refusal.count ?? 0, 'repository', 'repositories')}${named(refusal)}. Run git worktree list there and fix what it reports.`
  if (code === 'incomplete-archives')
    return `${localMachineLabel()} has more archived lanes than Phosphor can list (${refusal.count ?? 0} listed). Delete some archived lanes.`
  if (code === 'budget')
    return `Moving ${localMachineName()}’s lanes took too long and stopped before anything changed. If it happens again, archive lanes you no longer need.`
  if (code.startsWith('reconcile-'))
    return `The move did not account for every ${code.slice('reconcile-'.length)}, so nothing moved. Export diagnostics and report it.`
  return `Couldn’t move ${localMachineName()}’s lanes to the Phosphor service (${code}).`
}

/** A move refused for something to change: what, and that Retry (or a day) checks again. */
export function refusalLines(refusal: LocalMachineRefusal): string[] {
  return [
    refusalCause(refusal),
    `Until then ${localMachineName()} keeps running its lanes in Desktop. Once it’s fixed, press Retry in Settings → Advanced and restart Phosphor; otherwise Phosphor checks again a day later.`,
  ]
}
