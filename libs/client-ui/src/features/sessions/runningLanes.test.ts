import { describe, expect, it } from 'vitest'
import {
  orderRunningLanes,
  runningLaneCounts,
  runningLaneState,
  RUNNING_VISIBLE,
  type RunningLane,
} from './runningLanes'

const lane = (over: Partial<RunningLane> & { key: string }): RunningLane => ({
  title: over.key,
  state: 'working',
  at: 0,
  to: { sessionId: over.key },
  ...over,
})

describe('what a lane contributes to its machine', () => {
  it('lists the three states a machine counts', () => {
    expect(runningLaneState('working')).toBe('working')
    expect(runningLaneState('needs-input')).toBe('needs-input')
    expect(runningLaneState('failed')).toBe('failed')
  })

  it('says nothing about a lane that asks for nothing', () => {
    expect(runningLaneState('idle')).toBeUndefined()
    expect(runningLaneState('stopped')).toBeUndefined()
  })

  it('splits the list the way the machine’s words do', () => {
    const lanes = orderRunningLanes([
      lane({ key: 'a' }),
      lane({ key: 'b' }),
      lane({ key: 'c', state: 'needs-input' }),
      lane({ key: 'd', state: 'failed' }),
    ])
    expect(runningLaneCounts(lanes)).toEqual({ running: 2, needsYou: 2 })
  })
})

describe('the order one machine shows its lanes in', () => {
  it('puts a lane that can use your attention first', () => {
    const ordered = orderRunningLanes([
      lane({ key: 'working', at: 100 }),
      lane({ key: 'crashed', state: 'failed', at: 900 }),
      lane({ key: 'waiting', state: 'needs-input', at: 1 }),
    ])
    expect(ordered.map((l) => l.key)).toEqual(['waiting', 'crashed', 'working'])
  })

  it('puts the newest lane first inside a state', () => {
    const ordered = orderRunningLanes([
      lane({ key: 'older', at: 5_000 }),
      lane({ key: 'newer', at: 9_000 }),
      lane({ key: 'oldest', at: 1 }),
    ])
    expect(ordered.map((l) => l.key)).toEqual(['newer', 'older', 'oldest'])
  })

  it('leaves the list it was given alone', () => {
    const given = [lane({ key: 'idle-one' })]
    orderRunningLanes(given).push(lane({ key: 'added' }))
    expect(given.map((l) => l.key)).toEqual(['idle-one'])
  })
})

describe('how many lanes one machine may show', () => {
  it('is a small fixed number, because the menu that holds them is bounded', () => {
    // The menu has had as little as 365px of room, with 7 machine rows already
    // spent in it. Three sub-rows is what a machine gets before it hands the
    // rest of them to that machine's own list.
    expect(RUNNING_VISIBLE).toBe(3)
  })
})
