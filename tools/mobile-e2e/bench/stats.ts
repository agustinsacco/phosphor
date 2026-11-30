/** Latency statistics for the PWA-vs-realm benchmark (README.md). Pure: no device, no clock. */

/** Linear-interpolated percentile of `values`, `p` in [0, 1]. */
export function percentile(values: readonly number[], p: number): number {
  if (!values.length) throw new Error('No samples')
  const sorted = [...values].sort((a, b) => a - b)
  const at = (sorted.length - 1) * p
  const low = Math.floor(at)
  const high = Math.ceil(at)
  return sorted[low]! + (sorted[high]! - sorted[low]!) * (at - low)
}

export const median = (values: readonly number[]) => percentile(values, 0.5)
export const iqr = (values: readonly number[]) =>
  percentile(values, 0.75) - percentile(values, 0.25)

export type Metric = 'event-to-paint' | 'keypress-to-paint' | 'lane-open'

/** One trial's value: p95 for per-event latencies, the median for lane opens. */
export function trialValue(metric: Metric, samples: readonly number[], warmup = 0): number {
  const kept = samples.slice(warmup)
  return metric === 'lane-open' ? median(kept) : percentile(kept, 0.95)
}

export interface Verdict {
  metric: Metric
  pwa: number
  realm: number
  /** median(realm trials) − median(PWA trials), ms. */
  delta: number
  noise: number
  pass: boolean
}

/**
 * PASS iff the realm is no slower than the PWA beyond the PWA's own trial-to-trial spread
 * (its IQR), with a floor for frame and timer quantization: 2 ms, or 10 ms for lane opens,
 * whose spread is Host I/O. There is deliberately no one-frame margin.
 */
export function compare(
  metric: Metric,
  pwaTrials: readonly number[],
  realmTrials: readonly number[],
): Verdict {
  const pwa = median(pwaTrials)
  const realm = median(realmTrials)
  const noise = Math.max(metric === 'lane-open' ? 10 : 2, iqr(pwaTrials))
  const delta = realm - pwa
  return { metric, pwa, realm, delta, noise, pass: delta <= noise }
}
