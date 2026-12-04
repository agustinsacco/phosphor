import { expect, it, vi } from 'vitest'
import type { ClaudeAccountView, ClaudeUsageSnapshot } from '@phosphor/shared/models'
import { createQuotaHandoff, handoffTarget } from './quota-handoff'
import type { createAccountMoves } from './account-moves'

const NOW = 1_800_000_000_000
const usage = (percent: number, extra: Partial<ClaudeUsageSnapshot> = {}): ClaudeUsageSnapshot => ({
  fetchedAt: NOW - 60_000,
  stale: false,
  contributing: null,
  windows: [{ label: 'Current session', kind: 'five_hour', percentUsed: percent, resetsAt: null }],
  ...extra,
})
const view = (id: string, over: Partial<ClaudeAccountView> = {}): ClaudeAccountView =>
  ({
    account: { id, label: id, email: `${id}@example.com` },
    auth: { ok: true, loggedIn: true, email: `${id}@example.com` },
    usage: usage(10),
    cooldownUntil: null,
    ...over,
  }) as ClaudeAccountView
const noRead = vi.fn(async (_id: string) => ({ ok: false }) as const)

it('takes the first signed-in, unheld account with room, in routing order', async () => {
  const views = [
    view('default'),
    view('out', { auth: { ok: true, loggedIn: false } } as Partial<ClaudeAccountView>),
    view('held', { cooldownUntil: NOW + 60_000 }),
    view('full', { usage: usage(85) }),
    view('stale', { usage: usage(5, { stale: true }) }),
    view('old', { usage: usage(5, { fetchedAt: NOW - 3_600_000 }) }),
    view('work'),
  ]
  const read = vi.fn(async (_id: string) => ({ ok: true, snapshot: usage(90) }) as const)
  expect((await handoffTarget(views, 'default', read, NOW))?.account.id).toBe('work')
  // Only candidates without a fresh reading are read, and at most three of them.
  expect(read.mock.calls.map(([id]) => id)).toEqual(['stale', 'old'])
})

it('reads an account without a reading once, and never picks unknown usage', async () => {
  const views = [view('default'), view('idle', { usage: null })]
  expect(await handoffTarget(views, 'default', noRead, NOW)).toBeUndefined()
  const read = vi.fn(async (_id: string) => ({ ok: true, snapshot: usage(20) }) as const)
  expect((await handoffTarget(views, 'default', read, NOW))?.account.id).toBe('idle')
})

function harness(
  over: { enabled?: boolean; views?: ClaudeAccountView[]; move?: () => Promise<void> } = {},
) {
  let session = 's1'
  const move = vi.fn<ReturnType<typeof createAccountMoves>>(
    over.move ??
      (async () => {
        session = 's2'
      }),
  )
  const command = vi.fn(async () => ({ success: true }) as never)
  const log = vi.fn()
  const lane = {
    laneId: 'lane-1',
    sessionFile: '/lanes/a.jsonl',
    removedAt: null,
    model: { provider: 'pi-claude-cli', id: 'claude-opus-5-5' },
  }
  const handoff = createQuotaHandoff({
    enabled: () => over.enabled ?? true,
    store: { listLanes: () => [lane] as never },
    accounts: {
      accountViews: async () => ({ views: over.views ?? [view('default'), view('work')] }) as never,
    },
    readUsage: noRead,
    runtime: { accountForSession: () => 'default', command },
    sessionFor: () => session,
    move,
    log,
    now: () => NOW,
  })
  return { handoff, move, command, log }
}

it('moves a settled lane, checks quiet before and after the stop, and continues once', async () => {
  const h = harness()
  const say = vi.fn()
  let quiet = true
  const result = await h.handoff('/lanes/a.jsonl', () => quiet, say)
  expect(say).toHaveBeenCalledWith('Quota checkpoint saved. Moving this lane to work@example.com.')
  expect(h.move).toHaveBeenCalledOnce()
  const [laneId, accountId, authorized] = h.move.mock.calls[0]!
  expect([laneId, accountId]).toEqual(['lane-1', 'work'])
  expect(authorized!()).toBe(true)
  quiet = false
  expect(authorized!()).toBe(false)
  expect(h.command).toHaveBeenCalledOnce()
  expect(h.command.mock.calls[0]).toEqual([
    's2',
    expect.objectContaining({ type: 'prompt', message: expect.stringContaining('Continue from') }),
  ])
  expect(result).toBe('Moved to work@example.com and continued from the checkpoint.')
})

it('does nothing when the switch is off or the transcript is not a Host Claude lane', async () => {
  const off = harness({ enabled: false })
  expect(await off.handoff('/lanes/a.jsonl', () => true, vi.fn())).toBeNull()
  const other = harness()
  expect(await other.handoff('/lanes/other.jsonl', () => true, vi.fn())).toBeNull()
  expect(off.move).not.toHaveBeenCalled()
  expect(other.move).not.toHaveBeenCalled()
})

it('stays put without an eligible account, and sends no prompt after a failed move', async () => {
  const none = harness({ views: [view('default'), view('full', { usage: usage(95) })] })
  expect(await none.handoff('/lanes/a.jsonl', () => true, vi.fn())).toMatch(
    /No other Claude account .* under 80%/,
  )
  expect(none.move).not.toHaveBeenCalled()
  const failed = harness({
    move: async () => {
      throw new Error('account-not-ready')
    },
  })
  expect(await failed.handoff('/lanes/a.jsonl', () => true, vi.fn())).toMatch(
    /did not finish \(account-not-ready\)/,
  )
  expect(failed.command).not.toHaveBeenCalled()
  expect(failed.log).toHaveBeenCalledWith('host', 'quota.handoff_failed', {
    laneId: 'lane-1',
    code: 'account-not-ready',
  })
})
