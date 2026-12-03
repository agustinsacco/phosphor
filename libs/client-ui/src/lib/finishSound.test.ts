import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { FINISH_SOUNDS } from '@shared/models'
import {
  FINISH_SOUND_GAP_MS,
  finishNotes,
  playFinishSound,
  primeFinishSound,
  resetFinishSoundForTest,
} from './finishSound'

/** Just enough Web Audio to count the notes a sound schedules. */
function fakeAudio(initial: AudioContextState = 'running') {
  const started: number[] = []
  const state = { value: initial }
  const param = () => ({
    value: 0,
    setValueAtTime: vi.fn(),
    exponentialRampToValueAtTime: vi.fn(),
  })
  class FakeContext {
    currentTime = 0
    destination = {}
    get state() {
      return state.value
    }
    resume = vi.fn(() => {
      state.value = 'running'
      return Promise.resolve()
    })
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
  return { FakeContext, started, state }
}

beforeEach(() => resetFinishSoundForTest())
afterEach(() => vi.unstubAllGlobals())

/** The two notes a sound plays, without their overtones: the lowest-pitched note at each start time. */
const firstNotes = (notes: ReturnType<typeof finishNotes>) =>
  [...new Set(notes.map((note) => note.at))].map((at) =>
    notes
      .filter((note) => note.at === at)
      .reduce((low, note) => (note.freq < low.freq ? note : low)),
  )

it('rises for done, falls for an error and repeats for input, for every sound', () => {
  for (const sound of FINISH_SOUNDS.filter((s) => s !== 'off')) {
    const [doneA, doneB] = firstNotes(finishNotes(sound, 'done'))
    const [errA, errB] = firstNotes(finishNotes(sound, 'error'))
    const [inA, inB] = firstNotes(finishNotes(sound, 'input'))
    expect(doneB!.freq).toBeGreaterThan(doneA!.freq)
    expect(errB!.freq).toBeLessThan(errA!.freq)
    expect(inB!.freq).toBe(inA!.freq)
  }
})

it('plays nothing when off or when there is no Web Audio', () => {
  expect(playFinishSound('off', 'done')).toBe(false)
  expect(playFinishSound('chime', 'done', { volume: 0 })).toBe(false)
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

it('schedules nothing on a locked context, so no stale notes play later', () => {
  const { FakeContext, started } = fakeAudio('suspended')
  vi.stubGlobal('AudioContext', FakeContext)
  expect(playFinishSound('chime', 'done', { now: 10_000 })).toBe(false)
  expect(started).toHaveLength(0)
  // A silent finish does not use up the gap: the next one may still play.
  expect(playFinishSound('chime', 'done', { now: 10_001, force: true })).toBe(true)
})

it('a preview from a click resumes the context first, then plays once', async () => {
  const { FakeContext, started } = fakeAudio('suspended')
  vi.stubGlobal('AudioContext', FakeContext)
  expect(playFinishSound('bell', 'done', { force: true })).toBe(true)
  expect(started).toHaveLength(0)
  await Promise.resolve()
  await Promise.resolve()
  expect(started.length).toBeGreaterThan(0)
})

it('unlocks audio on the first gesture and then stops listening', async () => {
  const { FakeContext, state } = fakeAudio('suspended')
  vi.stubGlobal('AudioContext', FakeContext)
  const listeners = new Map<string, () => void>()
  const target = {
    addEventListener: vi.fn((type: string, fn: () => void) => listeners.set(type, fn)),
    removeEventListener: vi.fn((type: string) => listeners.delete(type)),
  }
  primeFinishSound(target as never)
  primeFinishSound(target as never)
  expect(target.addEventListener).toHaveBeenCalledTimes(2)
  listeners.get('pointerdown')!()
  await Promise.resolve()
  await Promise.resolve()
  expect(state.value).toBe('running')
  expect(listeners.size).toBe(0)
  expect(playFinishSound('chime', 'done', { now: 50_000 })).toBe(true)
})
