import { activeHold } from '@phosphor/shared/claude-session-account'
import type {
  ClaudeAccountView,
  ClaudeUsageSnapshot,
  ClaudeUsageSnapshotResult,
} from '@phosphor/shared/models'
import type { RuntimeLog } from '@phosphor/session-runtime/file-log'
import type { HostClaudeAccounts } from '../providers/accounts'
import type { HostRuntime } from '../session/runtime'
import type { HostStore } from '../lanes/store'
import type { createAccountMoves } from './account-moves'

/** A destination must have room for the rest of the work, by a reading no older than this. */
export const HANDOFF_TARGET_MAX_PERCENT = 80
const READING_MAX_AGE_MS = 15 * 60_000

const CONTINUE =
  'Phosphor moved this lane to another Claude account after the quota checkpoint. Continue from the checkpoint you recorded. Do not repeat completed tool calls; check uncertain actions before acting.'

type Usage = Pick<ClaudeUsageSnapshot, 'windows' | 'fetchedAt' | 'stale'>

/** A reading recent enough to decide on: not the CLI's cache, and under 15 minutes old. */
const isFresh = (usage: Usage | null | undefined, nowMs: number): usage is Usage =>
  !!usage && !usage.stale && nowMs - usage.fetchedAt <= READING_MAX_AGE_MS

/** A reading with room for the rest of the work: fresh, and under the cap in every window. */
export function hasRoom(usage: Usage | null | undefined, nowMs: number): boolean {
  return (
    isFresh(usage, nowMs) &&
    usage.windows.length > 0 &&
    usage.windows.every((w) => w.percentUsed < HANDOFF_TARGET_MAX_PERCENT)
  )
}

/**
 * The first account, in routing order, that may take the lane: signed in, not
 * held, and with room by a fresh reading. A candidate without one is read once,
 * up to three; unknown usage never qualifies, so a move cannot land on a full account.
 */
export async function handoffTarget(
  views: readonly ClaudeAccountView[],
  currentId: string | undefined,
  read: (id: string) => Promise<ClaudeUsageSnapshotResult | { ok: false }>,
  nowMs: number,
): Promise<ClaudeAccountView | undefined> {
  let reads = 0
  for (const view of views) {
    if (view.account.id === currentId || !view.auth.ok || view.auth.loggedIn !== true) continue
    if (activeHold(view.cooldownUntil, nowMs) !== null) continue
    if (hasRoom(view.usage, nowMs)) return view
    if (isFresh(view.usage, nowMs) || reads++ >= 3) continue
    const fresh = await read(view.account.id).catch(() => ({ ok: false }) as const)
    if (fresh.ok && hasRoom(fresh.snapshot, nowMs)) return view
  }
  return undefined
}

/**
 * After an opted-in lane's checkpoint settles, move it to the next eligible
 * Claude account and send one continuation. Claude to Claude only: the lane's
 * model and transcript stay the same. Every refusal leaves the lane running
 * where it is; a failed move leaves it stopped, as a manual move does.
 */
export function createQuotaHandoff(options: {
  enabled: () => boolean
  store: Pick<HostStore, 'listLanes'>
  accounts: Pick<HostClaudeAccounts, 'accountViews'>
  readUsage: (id: string) => Promise<ClaudeUsageSnapshotResult | { ok: false }>
  runtime: Pick<HostRuntime, 'accountForSession' | 'command'>
  sessionFor: (laneId: string) => string | null
  move: ReturnType<typeof createAccountMoves>
  log: RuntimeLog
  now?: () => number
}) {
  return async (
    file: string,
    quiet: () => boolean,
    say: (message: string) => void,
  ): Promise<string | null> => {
    if (!options.enabled()) return null
    const lane = options.store
      .listLanes()
      .find((l) => l.sessionFile === file && l.removedAt === null)
    const sessionId = lane && options.sessionFor(lane.laneId)
    if (!lane || !sessionId || lane.model?.provider !== 'pi-claude-cli') return null
    const currentId = options.runtime.accountForSession(sessionId)
    const views = (await options.accounts.accountViews()).views
    const now = (options.now ?? Date.now)()
    const target = await handoffTarget(views, currentId, options.readUsage, now)
    if (!target)
      return `No other Claude account is signed in with a recent reading under ${HANDOFF_TARGET_MAX_PERCENT}%. The account was not switched.`
    const label = target.auth.email ?? target.account.email ?? target.account.label
    const authorized = () => options.enabled() && quiet()
    say(`Quota checkpoint saved. Moving this lane to ${label}.`)
    try {
      await options.move(lane.laneId, target.account.id, authorized)
    } catch (error) {
      const code = error instanceof Error ? error.message : 'failed'
      options.log('host', 'quota.handoff_failed', { laneId: lane.laneId, code })
      return `The move to ${label} did not finish (${code}). Review the lane before resuming it.`
    }
    options.log('host', 'quota.handoff', { laneId: lane.laneId, accountId: target.account.id })
    const next = options.sessionFor(lane.laneId)
    if (!next) return `Moved to ${label}. The lane did not restart; resume it to continue.`
    // One continuation, never retried: an uncertain prompt is left to the user.
    const sent = await options.runtime
      .command(next, { type: 'prompt', message: CONTINUE })
      .then((r) => r.success)
      .catch(() => false)
    return sent
      ? `Moved to ${label} and continued from the checkpoint.`
      : `Moved to ${label}. The continuation was not confirmed; check the lane before prompting.`
  }
}
