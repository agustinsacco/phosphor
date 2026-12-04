import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { DEFAULT_AGENT_DIRECTIVES } from '@phosphor/shared/models'
import { hostAutoNameLanes, hostContextBudget, hostDirectives, hostLivePolicy } from './live-policy'

let dir: string
let configPath: string
const config = (extra = {}) =>
  JSON.stringify({
    version: 1,
    pi: { executable: '/usr/bin/pi' },
    repositories: ['/srv'],
    ...extra,
  })

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'host-directives-'))
  configPath = join(dir, 'config.json')
})
afterEach(() => rm(dir, { recursive: true, force: true }))

it('reads the toggles at each call, so the next lane sees a saved change', async () => {
  await writeFile(configPath, config(), { mode: 0o600 })
  const read = hostDirectives(configPath, {})
  expect(read()).toEqual(DEFAULT_AGENT_DIRECTIVES)
  await writeFile(configPath, config({ agentDirectives: { laneCharter: false } }))
  expect(read()).toEqual({ ...DEFAULT_AGENT_DIRECTIVES, laneCharter: false })
})

it('keeps the toggles it started with when the config is unreadable or invalid', async () => {
  const read = hostDirectives(configPath, { agentDirectives: { subagentPolicy: false } })
  await writeFile(configPath, '{"version":', { mode: 0o600 })
  expect(read().subagentPolicy).toBe(false)
  await writeFile(configPath, config({ agentDirectives: { laneCharter: 'no' } }))
  expect(read()).toEqual({ ...DEFAULT_AGENT_DIRECTIVES, subagentPolicy: false })
})

it('reads the context budget at each call, so the next lane sees a saved change', async () => {
  await writeFile(configPath, config(), { mode: 0o600 })
  const read = hostContextBudget(configPath, { contextBudget: '300k' })
  expect(read()).toBe('')
  await writeFile(configPath, config({ contextBudget: '150k' }))
  expect(read()).toBe('150k')
})

it('keeps the last valid budget when the config becomes unreadable', async () => {
  await writeFile(configPath, config({ contextBudget: '150k' }), { mode: 0o600 })
  const read = hostContextBudget(configPath, { contextBudget: '300k' })
  expect(read()).toBe('150k')
  await writeFile(configPath, '{"version":')
  expect(read()).toBe('150k')
})

it('keeps the budget it started with when the config is unreadable or invalid', async () => {
  const read = hostContextBudget(configPath, { contextBudget: '300k' })
  await writeFile(configPath, '{"version":', { mode: 0o600 })
  expect(read()).toBe('300k')
  await writeFile(configPath, config({ contextBudget: '77k' }))
  expect(read()).toBe('300k')
  expect(hostContextBudget(join(dir, 'missing.json'), {})()).toBe('')
})

it('reads automatic naming at each call, so the next lane sees a saved change', async () => {
  await writeFile(configPath, config(), { mode: 0o600 })
  const read = hostAutoNameLanes(configPath, {})
  expect(read()).toBe(true)
  await writeFile(configPath, config({ autoNameLanes: false }))
  expect(read()).toBe(false)
  await writeFile(configPath, '{"version":')
  expect(read()).toBe(false)
  await writeFile(configPath, config({ autoNameLanes: true }))
  expect(read()).toBe(true)
})

it('allows checkpoints only for exact named transcripts and fails closed on damaged config', async () => {
  const started = JSON.parse(config()) as Parameters<typeof hostLivePolicy>[1]
  const { checkpointEnabled } = hostLivePolicy(configPath, started)
  const file = '/lanes/work.jsonl'
  expect(checkpointEnabled(file)).toBe(false)
  await writeFile(configPath, config({ quotaCheckpointSessions: [file] }), { mode: 0o600 })
  expect(checkpointEnabled(file)).toBe(true)
  expect(checkpointEnabled('/other/work.jsonl')).toBe(false)
  await writeFile(configPath, config({ quotaCheckpointSessions: [file, '../other.jsonl'] }))
  expect(checkpointEnabled(file)).toBe(false)
  await writeFile(configPath, '{')
  expect(checkpointEnabled(file)).toBe(false)
})

it('reads lane priority at each lane start, off when absent or never valid', async () => {
  await writeFile(configPath, config(), { mode: 0o600 })
  const started = JSON.parse(config()) as Parameters<typeof hostLivePolicy>[1]
  const policy = hostLivePolicy(configPath, started)
  expect(policy.lowPriorityLanes()).toBe(false)
  await writeFile(configPath, config({ lowPriorityLanes: true }))
  expect(policy.lowPriorityLanes()).toBe(true)
  await writeFile(configPath, '{"version":')
  expect(policy.lowPriorityLanes()).toBe(true)
  await writeFile(configPath, config({ lowPriorityLanes: false }))
  expect(policy.lowPriorityLanes()).toBe(false)
})
