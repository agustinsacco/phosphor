/**
 * In-page probes, serialized into the measured page (no product code change). Each records a
 * latency at the requestAnimationFrame after the change: the frame that paints it.
 * Self-contained: Playwright sends the function's source, not its closure.
 */
export interface BenchSamples {
  /** Stamped delta `⟦n@t⟧` (t: stream wall clock) to its first painted frame. */
  events: number[]
  /** Composer keydown to its next frame. */
  keys: number[]
  /** Lane row pointerup to the frame that shows the lane's `ready` text. */
  opens: number[]
}
declare global {
  interface Window {
    bench?: BenchSamples & { armOpen(text: string): void }
  }
}

export function installProbes(): void {
  if (window.bench) return
  const seen = new Set<string>()
  const samples: BenchSamples = { events: [], keys: [], opens: [] }
  const marker = /⟦(\d+)@(\d+)⟧/g
  const scan = (text: string | null) => {
    for (const [, n, t] of (text ?? '').matchAll(marker)) {
      if (seen.has(n!)) continue
      seen.add(n!)
      requestAnimationFrame((ts) => samples.events.push(performance.timeOrigin + ts - Number(t)))
    }
  }
  new MutationObserver((records) => {
    for (const record of records)
      if (record.type === 'characterData') scan(record.target.textContent)
      else record.addedNodes.forEach((node) => scan(node.textContent))
  }).observe(document.documentElement, { subtree: true, childList: true, characterData: true })
  document.addEventListener(
    'keydown',
    (event) => {
      if (!(event.target instanceof HTMLTextAreaElement)) return
      const start = event.timeStamp
      requestAnimationFrame((ts) => samples.keys.push(ts - start))
    },
    true,
  )
  let ready: string | undefined
  document.addEventListener(
    'pointerup',
    (event) => {
      const text = ready
      if (!text) return
      ready = undefined
      const start = event.timeStamp
      const check = (ts: number) => {
        if (document.body.textContent?.includes(text)) samples.opens.push(ts - start)
        else requestAnimationFrame(check)
      }
      requestAnimationFrame(check)
    },
    true,
  )
  // The arrays are shared: the driver reads `window.bench.events` and the rest.
  window.bench = { ...samples, armOpen: (text) => (ready = text) }
}
