import { quotaCheckpoint } from './quota-checkpoint'
import type { LiveSession } from './session-registry'
import type { PlanUsageWindow, SessionPush } from '@shared/models'
import { PLAN_USAGE_STATUS_KEY } from '@shared/plan-usage'
import type { PiEvent } from '@shared/rpc'

interface Snapshot {
  windows: PlanUsageWindow[]
  fetchedAt: number
  stale?: boolean
}
type Result = { ok: true; snapshot: Snapshot } | { ok: false }
export interface UsageReaders {
  claude: (accountId: string) => Promise<Result>
  codex: () => Promise<Result>
}

const MINUTE = 60_000
const NORMAL = 5 * MINUTE

/** Named Codex meters do not declare which models they govern. Keep them in
 * the detail view, but never turn one into an account-wide warning. */
function limitingWindow(snapshot: Snapshot | undefined, model: string, now: number) {
  if (
    !snapshot ||
    snapshot.stale ||
    !Number.isFinite(snapshot.fetchedAt) ||
    snapshot.fetchedAt > now ||
    now - snapshot.fetchedAt >= NORMAL
  )
    return
  let highest: PlanUsageWindow | undefined
  for (const w of snapshot.windows) {
    if (!Number.isFinite(w.percentUsed) || w.percentUsed < 0 || w.percentUsed > 100) continue
    if (w.limit || (w.resetsAt !== null && w.resetsAt <= now)) continue
    const shared = w.kind === 'five_hour' || w.kind === 'weekly'
    const fable = w.label === 'Current week (Fable)' && /^claude-fable(?:-|$)/.test(model)
    if ((shared || fable) && (!highest || w.percentUsed > highest.percentUsed)) highest = w
  }
  return highest
}

interface Entry {
  snapshot?: Snapshot
  attempted: number
  pending: boolean
  failed: boolean
}

/** Machine-local, demand-driven. No timer, subprocess or RPC per tool call.
 * Only the lane's next completed tool batch consumes a background result. */
export function createLaneUsage(readers: UsageReaders, clock: () => number = Date.now) {
  const accounts = new Map<string, Entry>()
  return (event: PiEvent, accountId?: string): PlanUsageWindow | undefined => {
    if (
      event.type !== 'turn_end' ||
      !event.toolResults.length ||
      event.message.role !== 'assistant'
    )
      return
    const { provider, model } = event.message
    const claude = provider === 'pi-claude-cli'
    if (claude ? !accountId : provider !== 'openai-codex') return
    const key = claude ? `claude:${accountId}` : 'openai-codex'
    const now = clock()
    let entry = accounts.get(key)
    if (!entry) {
      for (const [k, e] of accounts)
        if (!e.pending && now - e.attempted >= NORMAL) accounts.delete(k)
      entry = { attempted: -Infinity, pending: false, failed: false }
      accounts.set(key, entry)
    }
    const window = limitingWindow(entry.snapshot, model ?? '', now)
    const interval = !entry.failed && window && window.percentUsed >= 80 ? MINUTE : NORMAL
    if (!entry.pending && now - entry.attempted >= interval) {
      const current = entry
      current.attempted = now
      current.pending = true
      void Promise.resolve()
        .then(() => (claude ? readers.claude(accountId!) : readers.codex()))
        .then((result) => {
          current.snapshot = result.ok && !result.snapshot.stale ? result.snapshot : undefined
          current.failed = !current.snapshot
        })
        .catch(() => {
          current.snapshot = undefined
          current.failed = true
        })
        .finally(() => {
          current.pending = false
        })
    }
    return window
  }
}

/** Publish cached advisories; request a checkpoint only for an opted-in Claude lane. */
export function bindLaneUsage(
  session: LiveSession,
  accountId: string | undefined,
  sample: ReturnType<typeof createLaneUsage>,
  emit: (push: SessionPush) => void,
  checkpointEnabled?: (file: string) => boolean,
): void {
  const checkpoint = checkpointEnabled && quotaCheckpoint(session, checkpointEnabled, emit)
  let critical = false
  let last = ''
  session.client.on('event', (event) => {
    if (
      event.type !== 'turn_end' ||
      !event.toolResults.length ||
      event.message.role !== 'assistant'
    )
      return
    const window = sample(event, accountId)
    // Stock pi does not identify the Codex account that billed a turn.
    const high = event.message.provider === 'pi-claude-cli' && (window?.percentUsed ?? 0) >= 95
    if (
      high &&
      !critical &&
      event.message.stopReason !== 'error' &&
      event.message.stopReason !== 'aborted'
    )
      checkpoint?.()
    critical = high
    const text =
      window && window.percentUsed >= 80
        ? `Last check · ${event.message.provider} · ${window.label}: ${window.percentUsed}% used`
        : undefined
    const key = text ?? ''
    if (key === last) return
    last = key
    emit({
      kind: 'extension-ui',
      request: {
        type: 'extension_ui_request',
        id: `usage:${session.sessionId}`,
        method: 'setStatus',
        statusKey: PLAN_USAGE_STATUS_KEY,
        statusText: text,
      },
    })
  })
}
