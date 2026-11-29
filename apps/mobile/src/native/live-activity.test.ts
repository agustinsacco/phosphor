import { describe, expect, it, vi } from 'vitest'
import {
  createLaneActivity,
  STALE_AFTER_MS,
  type ActivityHandle,
  type LaneActivityProps,
} from './live-activity'

function ports(options: { foreground?: boolean; orphans?: ActivityHandle[] } = {}) {
  const handle = { update: vi.fn(async () => {}), end: vi.fn(async () => {}) }
  const start = vi.fn((_props: LaneActivityProps, _url: string, _stale: Date) => handle)
  return {
    handle,
    start,
    activity: createLaneActivity({
      supported: () => true,
      start,
      existing: () => options.orphans ?? [],
      foreground: () => options.foreground ?? true,
      now: () => 1_000,
    }),
  }
}

describe('createLaneActivity', () => {
  it('starts with counts only, updates on change, and ends when nothing is left', () => {
    const p = ports()
    p.activity.show({ running: 2, waiting: 1 }, true)
    expect(p.start).toHaveBeenCalledWith(
      { running: 2, waiting: 1 },
      'phosphor://',
      new Date(1_000 + STALE_AFTER_MS),
    )
    p.activity.show({ running: 2, waiting: 1 }, true)
    expect(p.handle.update).not.toHaveBeenCalled()
    p.activity.show({ running: 1, waiting: 1 }, true)
    expect(p.handle.update).toHaveBeenCalledTimes(1)
    p.activity.show({ running: 0, waiting: 0 }, true)
    expect(p.handle.end).toHaveBeenCalledTimes(1)
  })

  it('never starts in the background or when off, clamps junk, and ends orphans once', () => {
    const orphan = { update: vi.fn(async () => {}), end: vi.fn(async () => {}) }
    const background = ports({ foreground: false, orphans: [orphan] })
    background.activity.show({ running: 1, waiting: 0 }, true)
    background.activity.show({ running: 1, waiting: 0 }, true)
    expect(background.start).not.toHaveBeenCalled()
    expect(orphan.end).toHaveBeenCalledTimes(1)
    const off = ports()
    off.activity.show({ running: 3, waiting: 0 }, false)
    expect(off.start).not.toHaveBeenCalled()
    const junk = ports()
    junk.activity.show({ running: -4, waiting: 1.5 }, true)
    expect(junk.start).not.toHaveBeenCalled()
    junk.activity.show({ running: 5000, waiting: 0 }, true)
    expect(junk.start.mock.calls[0]![0]).toEqual({ running: 999, waiting: 0 })
  })
})
