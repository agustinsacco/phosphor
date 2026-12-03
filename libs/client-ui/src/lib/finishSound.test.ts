import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  FINISH_SOUND_GAP_MS,
  finishNotes,
  playFinishSound,
  resetFinishSoundForTest,
} from './finishSound'

/** Just enough Web Audio to count the notes a sound schedules. */
function fakeAudio() {
  const started: number[] = []
  const param = () => ({
    value: 0,
    setValueAtTime: vi.fn(),
    exponentialRampToValueAtTime: vi.fn(),
  })
  class FakeContext {
    currentTime = 0
    destination = {}
    resume = vi.fn(() => Promise.resolve())
    createOscillator() {
      return {
        type: 'sine',
        frequency: param(),
        connect: (node: unknown) => node,
        start: (at: number) => started.push(at),
        stop: vi.fn(),
      }
    }
    createGain() {
      return { gain: param(), connect: (node: unknown) => node }
    }
  }
  return { FakeContext, started }
}

beforeEach(() => resetFinishSoundForTest())
afterEach(() => vi.unstubAllGlobals())

it('rises for done, falls for an error and repeats for input', () => {
  for (const sound of ['chime', 'ping', 'pop'] as const) {
    const [doneA, doneB] = finishNotes(sound, 'done')
    const [errA, errB] = finishNotes(sound, 'error')
    const [inA, inB] = finishNotes(sound, 'input')
    expect(doneB!.freq).toBeGreaterThan(doneA!.freq)
    expect(errB!.freq).toBeLessThan(errA!.freq)
    expect(inB!.freq).toBe(inA!.freq)
  }
})

it('plays nothing when off or when there is no Web Audio', () => {
  expect(playFinishSound('off', 'done')).toBe(false)
  vi.stubGlobal('AudioContext', undefined)
  expect(playFinishSound('chime', 'done')).toBe(false)
})

it('schedules the notes, and lanes settling together make one sound', () => {
  const { FakeContext, started } = fakeAudio()
  vi.stubGlobal('AudioContext', FakeContext)
  expect(playFinishSound('chime', 'done', { now: 10_000 })).toBe(true)
  expect(started).toHaveLength(2)
  expect(playFinishSound('ping', 'error', { now: 10_000 + FINISH_SOUND_GAP_MS - 1 })).toBe(false)
  expect(started).toHaveLength(2)
  // The settings preview always plays.
  expect(playFinishSound('pop', 'done', { now: 10_001, force: true })).toBe(true)
  expect(playFinishSound('pop', 'done', { now: 10_001 + FINISH_SOUND_GAP_MS })).toBe(true)
  expect(started).toHaveLength(6)
})
