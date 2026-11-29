import { describe, expect, it, vi } from 'vitest'
import type { TailscaleInspection } from './tailscale'
import {
  ROUTE_REPAIR_FIRST_RETRY_MS,
  ROUTE_REPAIR_MAX_RETRY_MS,
  createRouteRepair,
} from './tailscale-repair'

const absent: TailscaleInspection = {
  name: 'bee.tail123.ts.net',
  readiness: 'ok',
  state: 'absent',
  endpoint: null,
  executable: '/fake/tailscale',
  port: 47615,
}

function repairWith(exitCode: number, allowed = true) {
  let now = 0
  const enable = vi.fn(async () => ({ exitCode, message: 'private' }))
  const log = vi.fn()
  const repair = createRouteRepair({ allowed: () => allowed, enable, now: () => now, log })
  return { repair, enable, log, advance: (ms: number) => (now += ms) }
}

describe('createRouteRepair', () => {
  it('adds the route back when Tailscale runs and the route is absent', async () => {
    const { repair, enable, log } = repairWith(0)
    expect(await repair(absent)).toBe(true)
    expect(enable).toHaveBeenCalledOnce()
    expect(log).toHaveBeenCalledExactlyOnceWith('tailscale.repair', {
      outcome: 'enabled',
      exitCode: 0,
    })
  })

  it.each<[string, Partial<TailscaleInspection>]>([
    ['our route', { state: 'ours' }],
    ['another route', { state: 'other' }],
    ['a Funnel route', { state: 'funnel' }],
    ['an unverifiable route', { state: 'unknown' }],
    ['stopped Tailscale', { readiness: 'stopped' }],
    ['missing Tailscale', { readiness: 'missing', executable: null }],
    ['no certified name', { name: null }],
  ])('leaves %s alone', async (_label, change) => {
    const { repair, enable, log } = repairWith(0)
    expect(await repair({ ...absent, ...change })).toBe(false)
    expect(enable).not.toHaveBeenCalled()
    expect(log).not.toHaveBeenCalled()
  })

  it('never repairs while the disable marker holds it back', async () => {
    const { repair, enable } = repairWith(0, false)
    expect(await repair(absent)).toBe(false)
    expect(enable).not.toHaveBeenCalled()
  })

  it('backs off after a failure, doubling up to an hour', async () => {
    const { repair, enable, log, advance } = repairWith(75)
    expect(await repair(absent)).toBe(false)
    expect(log).toHaveBeenLastCalledWith('tailscale.repair', { outcome: 'failed', exitCode: 75 })
    advance(ROUTE_REPAIR_FIRST_RETRY_MS - 1)
    await repair(absent)
    expect(enable).toHaveBeenCalledTimes(1)
    advance(1)
    await repair(absent)
    expect(enable).toHaveBeenCalledTimes(2)
    advance(2 * ROUTE_REPAIR_FIRST_RETRY_MS - 1)
    await repair(absent)
    expect(enable).toHaveBeenCalledTimes(2)
    advance(1)
    await repair(absent)
    expect(enable).toHaveBeenCalledTimes(3)
    for (let i = 0; i < 10; i++) {
      advance(ROUTE_REPAIR_MAX_RETRY_MS)
      await repair(absent)
    }
    expect(enable).toHaveBeenCalledTimes(13)
    expect(log).toHaveBeenCalledTimes(13)
  })

  it('counts a thrown change as a failed attempt', async () => {
    const enable = vi.fn(async () => Promise.reject(new Error('boom')))
    const log = vi.fn()
    const repair = createRouteRepair({ allowed: () => true, enable, now: () => 0, log })
    expect(await repair(absent)).toBe(false)
    expect(log).toHaveBeenCalledExactlyOnceWith('tailscale.repair', {
      outcome: 'failed',
      exitCode: null,
    })
  })
})
