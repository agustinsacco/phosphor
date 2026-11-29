import { afterEach, describe, expect, it, vi } from 'vitest'
import { MOBILE_BRIDGE_LIMITS } from '@phosphor/shared/mobile-bridge'
import { FORWARD_STALL_MS, createForwarder } from './forward'

const flush = () => new Promise<void>((resolve) => queueMicrotask(resolve))
function forwarder(post: (fields: string) => number = () => ++seq) {
  const overflow = vi.fn()
  return { f: createForwarder({ post, overflow }), overflow }
}
let seq = 0
afterEach(() => {
  vi.useRealTimers()
})

describe('createForwarder', () => {
  it('a fence frees both outstanding credits, so the next document gets events', async () => {
    const posted: string[] = []
    const { f } = forwarder((fields) => (posted.push(fields), ++seq))
    f.enqueue('a', [])
    await flush()
    f.enqueue('b', [])
    await flush()
    expect(f.pending().unacked).toBe(2)
    f.reset()
    expect(f.pending()).toEqual({ unacked: 0, queued: 0 })
    f.enqueue('c', [])
    await flush()
    expect(posted.at(-1)).toContain('"topic":"c"')
  })

  it('counts UTF-8 bytes against the live bound while behind', async () => {
    const { f, overflow } = forwarder()
    f.enqueue('a', [])
    await flush()
    f.enqueue('b', [])
    await flush()
    // 200k code units, 600 KB of UTF-8: over the 512 KiB bound.
    const text = '€'.repeat(200_000)
    expect(text.length).toBeLessThan(MOBILE_BRIDGE_LIMITS.liveEventBytes)
    f.enqueue('c', [text])
    expect(overflow).toHaveBeenCalledTimes(1)
  })

  it('a batch the endpoint refuses recovers instead of vanishing', async () => {
    const { f, overflow } = forwarder(() => 0)
    f.enqueue('a', [])
    await flush()
    expect(overflow).toHaveBeenCalledTimes(1)
  })

  it('no ack within 10 s resets credit and resyncs', async () => {
    vi.useFakeTimers()
    const { f, overflow } = forwarder()
    f.enqueue('a', [])
    await flush()
    f.enqueue('b', [])
    await flush()
    vi.advanceTimersByTime(FORWARD_STALL_MS)
    expect(overflow).toHaveBeenCalledTimes(1)
    expect(f.pending().unacked).toBe(0)
  })
})
