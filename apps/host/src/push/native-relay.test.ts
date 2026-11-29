import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AttentionEvent } from '@phosphor/shared/host-protocol'
import {
  parseNativePushNotifyRequest,
  type NativePushNotifyRequest,
  type NativePushNotifyResponse,
} from '@phosphor/shared/control-api'
import type { TopicFrame } from '../lanes/stream/topic'
import { ControlFailure } from '../control/client'
import { createNativePushRelay } from './native-relay'

const LANE = '00000000-0000-4000-8000-000000000007'
const OTHER = '00000000-0000-4000-8000-000000000008'
const event = (overrides: Partial<AttentionEvent> = {}): AttentionEvent => ({
  id: `${LANE}:1`,
  laneId: LANE,
  kind: 'finished',
  attention: 1,
  at: '2026-11-29T12:00:00.000Z',
  title: 'A private lane title',
  ...overrides,
})

function setup(answer?: (body: NativePushNotifyRequest) => Promise<NativePushNotifyResponse>) {
  const listeners = new Set<(frame: TopicFrame | null) => void>()
  let clock = 1_000_000
  let seed = 0
  const notify = vi.fn(answer ?? (async () => ({ outcome: 'sent' as const, sent: 1, failed: 0 })))
  const log = vi.fn()
  const relay = createNativePushRelay({
    lanesTopic: {
      listen: (listener) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
    },
    notify: (body) => notify(body),
    now: () => clock,
    random: (size) => new Uint8Array(size).fill(++seed),
    log,
  })
  const emit = (e: AttentionEvent) => {
    for (const listener of listeners)
      listener({ type: 'attention', cursor: { epoch: '0123456789abcdef', seq: 1 }, event: e })
  }
  const settle = () => vi.waitFor(() => expect(relay.pending()).toBe(0))
  return {
    relay,
    notify,
    log,
    emit,
    settle,
    listeners,
    advance: (ms: number) => (clock += ms),
  }
}

afterEach(() => vi.useRealTimers())

describe('createNativePushRelay', () => {
  it('sends a kind and a fresh reference only: no lane id, title or receipt', async () => {
    const s = setup()
    s.emit(event({ kind: 'needs-input' }))
    await s.settle()
    expect(s.notify).toHaveBeenCalledTimes(1)
    const [body] = s.notify.mock.calls[0]!
    expect(parseNativePushNotifyRequest(body).ok).toBe(true)
    expect(body).toEqual({
      v: 1,
      kind: 'needs-input',
      ref: Buffer.alloc(16, 1).toString('base64url'),
    })
    expect(JSON.stringify(s.notify.mock.calls)).not.toContain(LANE)
    expect(JSON.stringify(s.log.mock.calls)).not.toContain(LANE)
    expect(s.log).toHaveBeenCalledWith('push.native.notify', {
      outcome: 'sent',
      sent: 1,
      failed: 0,
    })
  })

  it('ignores routine and non-attention frames and never sends inside the publication', async () => {
    const s = setup()
    s.emit(event({ kind: 'routine-finished' }))
    for (const listener of s.listeners) listener(null)
    s.emit(event())
    expect(s.notify).not.toHaveBeenCalled()
    await s.settle()
    expect(s.notify).toHaveBeenCalledTimes(1)
  })

  it("lets a newer attention replace a lane's waiting one, one request at a time", async () => {
    let release!: () => void
    const s = setup(
      () =>
        new Promise((done) => {
          release = () => done({ outcome: 'sent', sent: 1, failed: 0 })
        }),
    )
    s.emit(event({ laneId: OTHER }))
    await vi.waitFor(() => expect(s.notify).toHaveBeenCalledTimes(1))
    s.emit(event({ kind: 'finished' }))
    s.emit(event({ kind: 'failed' }))
    release()
    await vi.waitFor(() => expect(s.notify).toHaveBeenCalledTimes(2))
    release()
    await s.settle()
    expect(s.notify.mock.calls.map(([body]) => body.kind)).toEqual(['finished', 'failed'])
  })

  it('pauses for an hour when control is unconfigured or lacks the route', async () => {
    for (const answer of [
      async () => ({ outcome: 'unconfigured' as const, sent: 0, failed: 0 }),
      async () => Promise.reject(new ControlFailure('not-found')),
    ]) {
      const s = setup(answer)
      s.emit(event())
      await s.settle()
      s.emit(event({ laneId: OTHER }))
      await s.settle()
      expect(s.notify).toHaveBeenCalledTimes(1)
      expect(s.log).toHaveBeenCalledWith('push.native.unconfigured', expect.any(Object))
      s.advance(3_600_000)
      s.emit(event({ laneId: OTHER }))
      await s.settle()
      expect(s.notify).toHaveBeenCalledTimes(2)
    }
  })

  it('retries a transport failure once with the same reference, then gives up', async () => {
    vi.useFakeTimers()
    const s = setup(async () => Promise.reject(new ControlFailure('offline')))
    s.emit(event())
    await vi.advanceTimersByTimeAsync(0)
    expect(s.notify).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(s.notify).toHaveBeenCalledTimes(2)
    expect(s.notify.mock.calls[1]![0].ref).toBe(s.notify.mock.calls[0]![0].ref)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(s.notify).toHaveBeenCalledTimes(2)
    expect(s.log).toHaveBeenCalledWith('push.native.failed', { reason: 'offline' })
  })

  it('does not retry a refusal such as a removed Host', async () => {
    vi.useFakeTimers()
    const s = setup(async () => Promise.reject(new ControlFailure('gone')))
    s.emit(event())
    await vi.advanceTimersByTimeAsync(10_000)
    expect(s.notify).toHaveBeenCalledTimes(1)
    expect(s.log).toHaveBeenCalledWith('push.native.failed', { reason: 'gone' })
  })

  it('bounds the waiting queue and stops on close', async () => {
    let release!: () => void
    const s = setup(
      () =>
        new Promise((done) => {
          release = () => done({ outcome: 'sent', sent: 1, failed: 0 })
        }),
    )
    s.emit(event())
    await vi.waitFor(() => expect(s.notify).toHaveBeenCalledTimes(1))
    for (let i = 0; i < 40; i++)
      s.emit(event({ laneId: `00000000-0000-4000-8000-${String(100 + i).padStart(12, '0')}` }))
    expect(s.relay.pending()).toBe(33)
    expect(s.log).toHaveBeenCalledWith('push.native.dropped', { reason: 'queue' })
    s.relay.close()
    release()
    s.emit(event({ laneId: OTHER }))
    await s.settle()
    expect(s.notify).toHaveBeenCalledTimes(1)
  })
})
