import { EventEmitter } from 'node:events'
import { expect, it, vi } from 'vitest'
import type { RpcCommand } from '@shared/rpc'
import { quotaCheckpoint, type QuotaCheckpointPolicy } from './quota-checkpoint'
import type { LiveSession } from './session-registry'

type Liveness = 'idle' | 'busy' | 'subagents'

/** A pi that queues the steer and answers `/phosphor-liveness` with `liveness`. */
function lane(liveness: Liveness, options: { known?: boolean; startOnProbe?: boolean } = {}) {
  const client = Object.assign(new EventEmitter(), {
    alive: true,
    sessionFile: '/lanes/a.jsonl',
    request: vi.fn(async (command: RpcCommand) => {
      if (command.type === 'steer') return { success: true, data: { disposition: 'queued' } }
      if (command.type === 'get_commands')
        return {
          success: true,
          data: { commands: options.known === false ? [] : [{ name: 'phosphor-liveness' }] },
        }
      if (command.type === 'prompt') {
        const token = command.message.split(' ')[1]
        if (options.startOnProbe) client.emit('event', { type: 'agent_start' })
        client.emit('extension-ui', {
          method: 'setStatus',
          statusKey: 'phosphor-reload',
          statusText: JSON.stringify({ token, outcome: liveness }),
        })
        return { success: true }
      }
      return { success: true }
    }),
  })
  const emit = vi.fn()
  const session = { sessionId: 's1', client } as unknown as LiveSession
  return { client, emit, session }
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))
const notices = (emit: ReturnType<typeof vi.fn>) =>
  emit.mock.calls.map(([push]) => (push as { request: { message: string } }).request.message)

async function settle(
  liveness: Liveness,
  handoff: NonNullable<QuotaCheckpointPolicy['handoff']>,
  options: { aborted?: boolean; known?: boolean; startOnProbe?: boolean } = {},
) {
  const h = lane(liveness, options)
  const ask = quotaCheckpoint(h.session, { enabled: () => true, handoff }, h.emit)
  ask()
  await flush()
  h.client.emit('event', { type: 'agent_settled', aborted: options.aborted === true })
  await flush()
  await flush()
  return h
}

it('hands a clean, idle settle to the machine once, with a quiet check that survives the stop', async () => {
  const handoff = vi.fn<NonNullable<QuotaCheckpointPolicy['handoff']>>(async (_file, quiet) => {
    expect(quiet()).toBe(true)
    return 'Moved to work@example.com and continued from the checkpoint.'
  })
  const h = await settle('idle', handoff)
  expect(handoff).toHaveBeenCalledOnce()
  expect(handoff.mock.calls[0]![0]).toBe('/lanes/a.jsonl')
  h.client.emit('exit', { code: 0 })
  expect(handoff.mock.calls[0]![1]()).toBe(true)
  h.client.emit('event', { type: 'agent_start' })
  expect(handoff.mock.calls[0]![1]()).toBe(false)
  expect(notices(h.emit)).toContain('Moved to work@example.com and continued from the checkpoint.')
})

it.each(['busy', 'subagents'] as const)(
  'keeps the lane where it is when pi reports %s',
  async (live) => {
    const handoff = vi.fn<NonNullable<QuotaCheckpointPolicy['handoff']>>()
    const h = await settle(live, handoff)
    expect(handoff).not.toHaveBeenCalled()
    expect(notices(h.emit).at(-1)).toMatch(/still live. The account was not switched/)
  },
)

it('keeps the lane where it is when pi cannot answer the liveness probe', async () => {
  const handoff = vi.fn<NonNullable<QuotaCheckpointPolicy['handoff']>>()
  const h = await settle('idle', handoff, { known: false })
  expect(handoff).not.toHaveBeenCalled()
  expect(notices(h.emit).at(-1)).toMatch(/The account was not switched/)
})

it('never hands off an aborted run', async () => {
  const handoff = vi.fn<NonNullable<QuotaCheckpointPolicy['handoff']>>()
  const h = await settle('idle', handoff, { aborted: true })
  expect(handoff).not.toHaveBeenCalled()
  expect(notices(h.emit).at(-1)).toBe('Run aborted. Review the transcript before continuing.')
})

it('keeps the manual notice when the machine has no handoff', async () => {
  const h = lane('idle')
  const ask = quotaCheckpoint(h.session, { enabled: () => true }, h.emit)
  ask()
  await flush()
  h.client.emit('event', { type: 'agent_settled', aborted: false })
  await flush()
  expect(notices(h.emit).at(-1)).toBe(
    'Lane settled. Check what was saved before switching accounts.',
  )
  expect(h.client.request.mock.calls.map(([c]) => c.type)).toEqual(['steer'])
})

it('fails closed when a run starts while the probe is answered', async () => {
  const handoff = vi.fn<NonNullable<QuotaCheckpointPolicy['handoff']>>()
  const h = await settle('idle', handoff, { startOnProbe: true })
  expect(handoff).not.toHaveBeenCalled()
  expect(notices(h.emit).at(-1)).toMatch(/still live/)
})
