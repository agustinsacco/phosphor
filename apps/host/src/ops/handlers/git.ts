import { parsePrUrl, PR_SUMMARY_BATCH_SIZE } from '@phosphor/shared/github-pr-refs'
import type { GhPrRef, GhRepoPullRequests } from '@phosphor/shared/models'
import { gitTracking } from '@phosphor/session-runtime/git/git-tracking'
import { OpRefusal } from '@phosphor/session-runtime/ops/builtins'
import { dataResult, fields, op, pageInventory } from '@phosphor/session-runtime/ops/results'
import type { OpHandler, OpHandlerContext } from '@phosphor/session-runtime/ops/types'
import type { DaemonHandlerDeps } from './index'
import { listBranches } from '@phosphor/session-runtime/git/branches'
import { listWorktreeMetadata } from '@phosphor/session-runtime/git/worktree-metadata'
import { laneRoot } from '../../features/files'
import { gitMutationHandlers, gitRefusal, ownerGit } from './git-checkout'
import { worktreeHandlers } from './worktrees'
import { checkoutRefusal } from './git-cause'
import { laneCall, requireRuntime, targetLane } from './lane-target'

function prRef(text: string): GhPrRef {
  const ref = parsePrUrl(text.trim())
  if (!ref) throw new OpRefusal('bad-request', `Name the pull request by its URL: ${text}`)
  return ref
}

const NO_PRS = 'No open pull requests for this checkout’s branches.'

/** The Host's PR reader answers null when GitHub could not be read; name what we can. */
async function prsUnavailable(cwd: string): Promise<OpRefusal> {
  const tracked = await gitTracking(cwd).catch(() => null)
  return new OpRefusal(
    'unavailable',
    tracked === false
      ? 'Pull requests are unavailable: this lane’s folder is not a Git checkout.'
      : 'Pull requests are unavailable: GitHub could not be read for this checkout (no GitHub remote, gh missing or signed out, rate limited, or timed out). Retry later.',
  )
}

/** The Host's git feature keeps Git's output private; name a folder outside any checkout. */
function checkoutCaller(deps: DaemonHandlerDeps) {
  return async (laneId: string, method: string, params: object, signal?: AbortSignal) => {
    try {
      return await laneCall(deps.lanes, method, { laneId, ...params }, signal)
    } catch (error) {
      if (!(error instanceof OpRefusal) || error.code !== 'unavailable') throw error
      const cwd = await laneRoot(deps, laneId).catch(() => null)
      return cwd === null ? Promise.reject(error) : checkoutRefusal(cwd, error)
    }
  }
}

async function listPrs(deps: DaemonHandlerDeps, lane: { cwd: string; repositoryId: string }) {
  const prs = (await laneCall(deps.lanes, 'github.prs', {
    repositoryId: lane.repositoryId,
  })) as GhRepoPullRequests | null
  if (prs === null) throw await prsUnavailable(lane.cwd)
  const result = dataResult(prs)
  if (typeof prs.byBranch !== 'object' || Object.keys(prs.byBranch).length > 0) return result
  return {
    ...result,
    text: prs.complete ? NO_PRS : `${NO_PRS} Some branches could not be checked.`,
  }
}

/**
 * Git and pull request reads for a lane's checkout, through the
 * Host's git and GitHub features. `git.info` is the lane's own summary.
 */
export function gitHandlers(deps: DaemonHandlerDeps): Readonly<Record<string, OpHandler>> {
  const summary = (ctx: OpHandlerContext) => {
    const lane = targetLane(ctx)
    const found = requireRuntime(deps.laneRuntime).summaryFor(lane.laneId)
    if (!found) throw new OpRefusal('unavailable', 'That lane is unavailable on this machine.')
    return found
  }
  const call = async (method: string, params: unknown) =>
    dataResult(await laneCall(deps.lanes, method, params))
  const checkoutCall = checkoutCaller(deps)
  return {
    ...gitMutationHandlers(deps),
    ...worktreeHandlers(deps),
    'git.diff': op<{ path?: string }>(async ({ path }, ctx) => {
      const { diff } = (await checkoutCall(
        targetLane(ctx).laneId,
        'git.diff',
        path ? { path } : {},
        ctx.signal,
      )) as { diff: string }
      // Limit by code points so a page never shortens a chunk or splits a surrogate pair.
      const chars = Array.from(diff)
      const rows = Array.from({ length: Math.ceil(chars.length / 1500) }, (_, i) => ({
        chunk: chars.slice(i * 1500, (i + 1) * 1500).join(''),
      }))
      const page = pageInventory(rows, ctx, fields('chunk'))
      return { ...page, text: page.data.map((r) => r.chunk).join('') || 'No changes on this page.' }
    }),
    'git.branches': op(async (_a, ctx) => {
      const cwd = await laneRoot(deps, targetLane(ctx).laneId).catch(gitRefusal)
      const { branches } = await listBranches(cwd, ownerGit(ctx.signal), true).catch(
        (error: unknown) => checkoutRefusal(cwd, error).catch(gitRefusal),
      )
      const rows = branches.map(({ name, isCurrent, worktreePath }) => ({
        ref: name,
        current: isCurrent,
        ...(worktreePath ? { path: worktreePath } : {}),
      }))
      return pageInventory(rows, ctx, fields('ref', 'current', 'path'))
    }),
    'git.worktrees': op(async (_a, ctx) => {
      const cwd = await laneRoot(deps, targetLane(ctx).laneId).catch(gitRefusal)
      const trees = await listWorktreeMetadata(cwd, ownerGit(ctx.signal)).catch((error: unknown) =>
        checkoutRefusal(cwd, error).catch(gitRefusal),
      )
      const rows = trees.map(({ path, branch, isMain, locked, prunable }) => ({
        ref: path,
        branch,
        state: isMain ? 'main' : locked ? 'locked' : prunable ? 'stale' : 'linked',
      }))
      return pageInventory(rows, ctx, fields('ref', 'branch', 'state'))
    }),
    'git.info': op((_a, ctx) => {
      const { cwd, branch, worktree, repositoryId } = summary(ctx)
      return dataResult({ cwd, branch, worktree, repositoryId })
    }),
    'git.status': op(async (_a, ctx) =>
      dataResult(await checkoutCall(targetLane(ctx).laneId, 'git.status', {})),
    ),
    'git.show': op<{ ref: string; path: string }>(async ({ ref, path }, ctx) =>
      dataResult(await checkoutCall(targetLane(ctx).laneId, 'git.show', { path, ref })),
    ),
    'pr.list': op((_a, ctx) => listPrs(deps, summary(ctx))),
    'pr.status': op<{ refs: string[] }>(({ refs }, ctx) => {
      targetLane(ctx)
      if (refs.length > PR_SUMMARY_BATCH_SIZE)
        throw new OpRefusal('bad-request', `Ask about at most ${PR_SUMMARY_BATCH_SIZE} PRs.`)
      return call('github.prSummaries', { refs: refs.map(prRef), options: {} })
    }),
    'pr.detail': op<{ ref: string }>(({ ref }, ctx) => {
      targetLane(ctx)
      return call('github.prDetail', { ref: prRef(ref), options: {} })
    }),
  }
}
