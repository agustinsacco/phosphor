import { expect, it, vi } from 'vitest'
import type { PlanUsageWindow } from '@shared/models'
import type { PiEvent } from '@shared/rpc'
import { createLaneUsage, type UsageReaders } from './lane-usage'
import { createSessionStartup } from './session-startup'
import { sessionFixture } from './__fixtures__/session-runtime'

const minute = 60_000
const batch = (
  provider = 'pi-claude-cli',
  model = 'claude-opus-5-5',
): Extract<PiEvent, { type: 'turn_end' }> => ({
  type: 'turn_end',
  message: { role: 'assistant', content: [], provider, model },
  toolResults: [
    { role: 'toolResult', toolCallId: '1', toolName: 'read', content: [], isError: false },
  ],
})
const five = (percentUsed: number): PlanUsageWindow => ({
  kind: 'five_hour',
  label: 'Current session',
  percentUsed,
  resetsAt: null,
})
const flush = () => new Promise<void>((resolve) => setImmediate(resolve))
function fixture(windows = [five(23)]) {
  let now = 0
  const read = async () => ({ ok: true as const, snapshot: { fetchedAt: now, windows } })
  const readers = {
    claude: vi.fn<UsageReaders['claude']>(read),
    codex: vi.fn<UsageReaders['codex']>(read),
  }
  const sample = createLaneUsage(readers, () => now)
  return {
    sample,
    ...readers,
    at: (time: number) => {
      now = time
    },
  }
}

it('ten live lanes share one nonblocking read across 100 batches; no compact or prompt', async () => {
  const h = sessionFixture()
  let release!: () => void
  const codex = vi.fn(async () => {
    await new Promise<void>((resolve) => {
      release = resolve
    })
    return { ok: true as const, snapshot: { windows: [five(96)], fetchedAt: Date.now() } }
  })
  const spawn = createSessionStartup({ ...h.runtime, usageReaders: { codex, claude: vi.fn() } })
  try {
    for (let i = 0; i < 10; i++) await spawn({ workspacePath: '/work' }, h.sink)
    const calls = h.clients.map((c) => c.request.mock.calls.length)
    for (let i = 0; i < 10; i++)
      for (const c of h.clients) c.emit('event', batch('openai-codex', 'gpt-6.2-sol'))
    await flush()
    expect(codex).toHaveBeenCalledTimes(1)
    expect(h.clients.map((c) => c.request.mock.calls.length)).toEqual(calls)
    release()
    await flush()
    const client = h.clients[0]!
    for (let i = 0; i < 4; i++) client.emit('event', batch('openai-codex', 'gpt-6.2-sol'))
    expect(
      h.emit.mock.calls.filter(
        ([p]) => p.kind === 'extension-ui' && p.request.statusKey === 'phosphor-plan-usage',
      ),
    ).toHaveLength(1)
    expect(codex).toHaveBeenCalledTimes(1)
  } finally {
    await h.registry.disposeAll()
  }
})

it('an opted-in saved lane steers once at 95%, never at agent_end, and reports a refused steer', async () => {
  const h = sessionFixture()
  const enabled = vi.fn((file: string) => file === '/lanes/a.jsonl')
  const spawn = createSessionStartup({
    ...h.runtime,
    checkpoint: { enabled },
    usageReaders: {
      codex: vi.fn(),
      claude: async () => ({ ok: true, snapshot: { fetchedAt: Date.now(), windows: [five(95)] } }),
    },
    policy: {
      ...h.runtime.policy,
      packages: async () => [
        { name: '@saccolabs/pi-claude-cli', version: '0.10.0', installed: true },
      ],
      account: async () => ({ id: 'work', env: {} }),
    },
  })
  try {
    await spawn({ workspacePath: '/work', provider: 'pi-claude-cli' }, h.sink)
    const c = h.clients[0]!
    c.sessionFile = '/lanes/a.jsonl'
    const turn = batch()
    c.emit('event', turn)
    await flush()
    const before = c.request.mock.calls.length
    for (let i = 0; i < 8; i++) c.emit('event', turn)
    await flush()
    expect(c.request.mock.calls.slice(before).map(([v]) => v.type)).toEqual(['steer'])
    expect(enabled.mock.calls).toEqual([['/lanes/a.jsonl']])
    expect(JSON.stringify(h.emit.mock.calls)).toContain('Checkpoint was not queued')
    c.emit('event', { type: 'agent_end', messages: [] })
    expect(JSON.stringify(h.emit.mock.calls)).not.toContain('Lane settled.')
  } finally {
    await h.registry.disposeAll()
  }
})

it('does not steer from provider-only Codex readings, even when the lane opted in', async () => {
  const h = sessionFixture()
  const spawn = createSessionStartup({
    ...h.runtime,
    checkpoint: { enabled: () => true },
    usageReaders: {
      codex: async () => ({ ok: true, snapshot: { fetchedAt: Date.now(), windows: [five(95)] } }),
      claude: vi.fn(),
    },
  })
  try {
    await spawn({ workspacePath: '/work', sessionPath: '/lanes/a.jsonl' }, h.sink)
    const c = h.clients[0]!
    const turn = batch('openai-codex', 'gpt-6.2-sol')
    c.emit('event', turn)
    await flush()
    c.emit('event', turn)
    await flush()
    expect(JSON.stringify(h.emit.mock.calls)).toContain('95% used')
    expect(c.request.mock.calls.map(([command]) => command.type)).not.toContain('steer')
  } finally {
    await h.registry.disposeAll()
  }
})

it('checks only completed batches for the billed provider and never falls back to a Claude login', async () => {
  const h = fixture()
  h.sample(batch())
  h.sample(batch('other'), 'slot')
  h.sample({ ...batch(), toolResults: [] }, 'slot')
  h.sample({ type: 'agent_start' }, 'slot')
  await flush()
  expect(h.claude).not.toHaveBeenCalled()
  expect(h.codex).not.toHaveBeenCalled()
  h.sample(batch(), 'a')
  h.sample(batch(), 'b')
  await flush()
  expect(h.claude.mock.calls).toEqual([['a'], ['b']])
  h.at(5 * minute - 1)
  h.sample(batch(), 'a')
  await flush()
  expect(h.claude).toHaveBeenCalledTimes(2)
  h.at(20 * minute)
  await flush()
  expect(h.claude).toHaveBeenCalledTimes(2)
  h.sample(batch(), 'a')
  await flush()
  expect(h.claude).toHaveBeenCalledTimes(3)
})

it('shortens the interval only for a known applicable window and backs off on failure', async () => {
  const h = fixture([
    five(12),
    { ...five(97), label: 'Current week (Fable)', kind: 'weekly_model' },
  ])
  h.sample(batch(), 'a')
  await flush()
  h.at(minute)
  expect(h.sample(batch(), 'a')?.percentUsed).toBe(12)
  await flush()
  expect(h.claude).toHaveBeenCalledTimes(1)
  h.claude.mockRejectedValueOnce(new Error('timeout'))
  expect(h.sample(batch('pi-claude-cli', 'claude-fable-5-2'), 'a')?.percentUsed).toBe(97)
  await flush()
  h.at(2 * minute)
  expect(h.sample(batch(), 'a')).toBeUndefined()
  await flush()
  expect(h.claude).toHaveBeenCalledTimes(2)
  h.at(6 * minute)
  h.sample(batch(), 'a')
  await flush()
  expect(h.claude).toHaveBeenCalledTimes(3)
})

it('does not use stale, reset or unscoped named-meter readings for routing warnings', async () => {
  const h = fixture([
    { ...five(100), resetsAt: 1 },
    { ...five(99), limit: { id: 'reasoning', name: 'Reasoning' } },
  ])
  const event = batch('openai-codex')
  h.sample(event)
  await flush()
  h.at(minute)
  expect(h.sample(event)).toBeUndefined()
  h.claude.mockResolvedValueOnce({
    ok: true,
    snapshot: { fetchedAt: minute, windows: [five(100)], stale: true },
  })
  h.sample(batch(), 'a')
  await flush()
  expect(h.sample(batch(), 'a')).toBeUndefined()
  expect(h.codex).toHaveBeenCalledTimes(1)
})
