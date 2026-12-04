import type { WorkspaceLeases } from '../owner/lease'
import type { LaneOp } from '@phosphor/shared/host-protocol'
import type { RuntimeLog } from '@phosphor/session-runtime/file-log'
import { worktreeGitDeadline } from './worktree-git'
import { gitTracksFolder, laneWorktreePath, prepareLaneFolder } from './worktree'
import type { Controller, HostStore, StoredLane } from './store'

export interface LaneSessions {
  start(input: {
    repository: string
    provider?: string
    model?: string
    thinkingLevel?: string
    name?: string
    claudeAccountId?: string
  }): Promise<{ sessionId: string; sessionFile: string | null }>
  attach(laneId: string, sessionId: string): Promise<void>
  stop(sessionId: string): Promise<void>
}
export async function createLane(
  ports: {
    leases?: WorkspaceLeases
    store: HostStore
    sessions: LaneSessions
    log: RuntimeLog
    closed?: () => boolean
  },
  input: {
    root: string
    op: Extract<LaneOp, { type: 'lane.create' }>
    controller: Controller
    worktreeDeadline?: number
    onStored?: (laneId: string) => void
  },
): Promise<StoredLane> {
  const { op } = input
  // Clients offer "new branch" for every Host folder. Where git does not track the
  // folder, the lane runs in place, as This Mac does when it hides that toggle.
  const deadline = op.worktree ? (input.worktreeDeadline ?? worktreeGitDeadline()) : undefined
  const worktree = op.worktree && (await gitTracksFolder(input.root)) ? op.worktree : null
  const create = () => startInFolder(ports, input, worktree, deadline)
  if (!ports.leases) return create()
  const cwd = worktree ? laneWorktreePath(input.root, worktree.branch) : input.root
  return ports.leases.withUse(cwd, 'live-lane', create)
}

async function startInFolder(
  ports: Parameters<typeof createLane>[0],
  input: Parameters<typeof createLane>[1],
  worktree: NonNullable<typeof input.op.worktree> | null,
  deadline: number | undefined,
) {
  const { op, controller } = input
  const folder = await prepareLaneFolder({
    root: input.root,
    worktree,
    log: ports.log,
    ...(deadline === undefined ? {} : { deadline }),
  })
  let sessionId: string | undefined
  let laneId: string | undefined
  try {
    const session = await ports.sessions.start({
      repository: folder.cwd,
      ...(op.provider === undefined || op.model === undefined ? {} : { provider: op.provider }),
      ...(op.model === undefined ? {} : { model: op.model }),
      ...(op.thinkingLevel === undefined ? {} : { thinkingLevel: op.thinkingLevel }),
      ...(op.name === undefined ? {} : { name: op.name }),
      ...(op.claudeAccountId === undefined ? {} : { claudeAccountId: op.claudeAccountId }),
    })
    sessionId = session.sessionId
    if (ports.closed?.()) throw new Error('lane commands closed')
    const lane = ports.store.ensureLane(
      {
        repositoryId: op.repositoryId,
        cwd: folder.cwd,
        sessionFile: session.sessionFile,
        worktree: worktree !== null,
        title: op.name ?? null,
        branch: folder.branch,
        provider: op.provider !== undefined && op.model !== undefined ? op.provider : null,
        model: op.provider !== undefined && op.model !== undefined ? op.model : null,
      },
      { controller },
    )
    laneId = lane.laneId
    input.onStored?.(laneId)
    if (ports.closed?.()) throw new Error('lane commands closed')
    await ports.sessions.attach(laneId, sessionId)
    return lane
  } catch (error) {
    if (laneId !== undefined && !ports.closed?.()) {
      try {
        ports.store.markRemoved(laneId)
      } catch {
        // Cleanup cannot replace the start or attachment error.
      }
    }
    if (sessionId !== undefined) {
      try {
        await ports.sessions.stop(sessionId)
      } catch {
        // Stop may throw before returning a promise.
      }
    }
    await folder.undo()
    throw error
  }
}
