import type { IpcInvokeChannel } from '@phosphor/shared/ipc'

/**
 * This Mac in-app while the merge question is pending (`inAppReadOnly`): the
 * invoke channels that write lanes the service may own. `handle()` refuses
 * them after the remote router, so other machines' keys still reach their
 * Hosts. Spawns and resumes also meet the registry's guard, and the in-app
 * routine and maintenance schedulers do not start (`startup.ts`).
 */
export const READ_ONLY_REFUSED: ReadonlySet<IpcInvokeChannel> = new Set<IpcInvokeChannel>([
  // Start or resume a lane.
  'pi:createSession',
  // Transcript edits, forks, deletes, archives and their restores.
  'sessions:appendLabel',
  'sessions:jump',
  'sessions:forkAt',
  'sessions:forkClaudeLedger',
  'sessions:delete',
  'sessions:archive',
  'sessions:restoreArchive',
  'sessions:purgeArchive',
  // Worktrees for lanes.
  'git:addWorktree',
  'git:createLaneWorktree',
  // The service may run a lane in it; Desktop's empty registry cannot tell.
  'git:removeWorktree',
  'sessions:restoreWorktree',
  'sessions:recreateWorktree',
  // Routine runs and the lanes a routine deletes with it.
  'routines:run',
  'routines:delete',
  // No scheduler runs, so the background tray has no job.
  'routines:background',
  // Lane cleanup, and the sandbox folders that hold lanes.
  'maintenance:run',
  'app:createSandbox',
  'app:renameSandbox',
  'app:deleteSandbox',
])

/** A lane move writes This Mac's transcripts when This Mac is either end. */
function movesLocalLane(args: readonly unknown[]): boolean {
  const request = args[0] as
    { source?: { machine?: unknown }; target?: { machine?: unknown } } | undefined
  return request?.source?.machine === 'local' || request?.target?.machine === 'local'
}

export function refusesWhileReadOnly(channel: IpcInvokeChannel, args: readonly unknown[]): boolean {
  if (channel === 'hosts:laneMove') return movesLocalLane(args)
  return READ_ONLY_REFUSED.has(channel)
}
