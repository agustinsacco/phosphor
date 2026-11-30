/**
 * In-page probes, serialized into the measured page (no product code change). Each records a
 * latency at the requestAnimationFrame after the change: the frame that paints it.
 * Self-contained: Playwright sends the function's source, not its closure.
 */
export interface BenchSamples {
  /** Stamped delta `⟦n@t⟧` (t: stream wall clock) to its first painted frame. */
  events: number[]
  /** Composer keydown to the frame after its input changed the composer. */
  keys: number[]
  /** Lane row pointerup to the first frame on that lane's route showing its header and text. */
  opens: number[]
}
declare global {
  interface Window {
    bench?: BenchSamples & { armOpen(text: string, lane: string): void }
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
  // A key counts only once its input changed the composer: keydown time to the next frame.
  let keyDown: number | undefined
  document.addEventListener(
    'keydown',
    (event) => {
      if (event.target instanceof HTMLTextAreaElement) keyDown = event.timeStamp
    },
    true,
  )
  document.addEventListener(
    'input',
    (event) => {
      const start = keyDown
      keyDown = undefined
      if (start === undefined || !(event.target instanceof HTMLTextAreaElement)) return
      requestAnimationFrame((ts) => samples.keys.push(ts - start))
    },
    true,
  )
  let ready: { text: string; lane: string } | undefined
  /** The open lane's header names it (`Lane menu, <name>`), which the lane list never does. */
  const showsLane = (lane: string) =>
    Array.from(document.querySelectorAll('[aria-label]')).some((node) =>
      node.getAttribute('aria-label')?.startsWith(`Lane menu, ${lane}`),
    )
  document.addEventListener(
    'pointerup',
    (event) => {
      const target = ready
      if (!target) return
      ready = undefined
      const start = event.timeStamp
      // That lane, on a lane route, with its transcript: never the list or the previous lane.
      const check = (ts: number) => {
        if (
          location.pathname.startsWith('/lanes/') &&
          showsLane(target.lane) &&
          document.body.textContent?.includes(target.text)
        )
          samples.opens.push(ts - start)
        else requestAnimationFrame(check)
      }
      requestAnimationFrame(check)
    },
    true,
  )
  // The arrays are shared: the driver reads `window.bench.events` and the rest.
  window.bench = { ...samples, armOpen: (text, lane) => (ready = { text, lane }) }
}
