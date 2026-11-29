import { describe, expect, it } from 'vitest'
import { compare, iqr, median, percentile, trialValue } from './stats'

describe('bench stats', () => {
  it('interpolates percentiles and the IQR', () => {
    const values = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
    expect(percentile(values, 0.95)).toBeCloseTo(9.55)
    expect(median([5, 1, 3])).toBe(3)
    expect(iqr(values)).toBeCloseTo(4.5)
    expect(() => percentile([], 0.5)).toThrow()
  })

  it('takes p95 per trial for event latencies and the median for lane opens, after warmup', () => {
    const samples = [1000, ...Array.from({ length: 100 }, (_, i) => i)]
    expect(trialValue('event-to-paint', samples, 1)).toBeCloseTo(94.05)
    expect(trialValue('lane-open', samples, 1)).toBeCloseTo(49.5)
  })

  it('noise floor and IQR rule on synthetic trials', () => {
    const pwa = [10, 11, 12, 13, 14, 15, 16]
    // IQR 3 ms beats the 2 ms floor: 3 ms slower passes, 4 ms fails.
    expect(
      compare(
        'event-to-paint',
        pwa,
        pwa.map((v) => v + 3),
      ).pass,
    ).toBe(true)
    expect(
      compare(
        'event-to-paint',
        pwa,
        pwa.map((v) => v + 4),
      ).pass,
    ).toBe(false)
    // A steady PWA leaves the floor: 2 ms passes, 2.5 ms fails; a frame (16.7 ms) never hides.
    const steady = [10, 10, 10, 10, 10, 10, 10]
    expect(
      compare(
        'keypress-to-paint',
        steady,
        steady.map((v) => v + 2),
      ).pass,
    ).toBe(true)
    expect(
      compare(
        'keypress-to-paint',
        steady,
        steady.map((v) => v + 2.5),
      ).pass,
    ).toBe(false)
    expect(
      compare(
        'lane-open',
        steady,
        steady.map((v) => v + 10),
      ).pass,
    ).toBe(true)
    expect(
      compare(
        'lane-open',
        steady,
        steady.map((v) => v + 11),
      ).pass,
    ).toBe(false)
  })

  it('a dry run of the PWA against itself passes', () => {
    const run = [41, 39, 44, 40, 42, 43, 38]
    const rerun = [40, 43, 39, 44, 41, 38, 42]
    for (const metric of ['event-to-paint', 'keypress-to-paint', 'lane-open'] as const)
      expect(compare(metric, run, rerun)).toMatchObject({ pass: true, delta: 0 })
  })
})
