/** How long a backgrounded app keeps its Host sockets (decision for broker review P0-3). */
export const SUSPEND_GRACE_MS = 10_000

export interface SuspendPorts {
  /** Wall clock: the OS may freeze JS in the background, so the timer alone can't be trusted. */
  now(): number
  /**
   * Close every Host socket and void grant and dial flights and replay state, keeping each
   * Host's last-known view (reconnecting) for the realm (`hosts.suspend`).
   */
  suspend(): void
  /** Probe the kept sockets now; a dead one goes straight to its reconnect path. */
  wake(): void
  /** Re-admit Hosts from a fresh directory read before any dial. */
  readDirectory(): void
}

/**
 * Background keeps the pool for a 10 s grace (no grant or dial is admitted meanwhile), then
 * suspends it. A foreground within the grace probes the sockets at once, as the PWA's resume
 * does; a later one, measured by wall clock, suspends if the timer never ran and re-reads the
 * directory.
 */
export function createSuspension(ports: SuspendPorts) {
  let since: number | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  let suspended = false
  function suspendNow() {
    clearTimeout(timer)
    timer = undefined
    if (suspended) return
    suspended = true
    ports.suspend()
  }
  return {
    background() {
      if (since !== null) return
      since = ports.now()
      timer = setTimeout(suspendNow, SUSPEND_GRACE_MS)
    },
    foreground() {
      const away = since
      since = null
      clearTimeout(timer)
      timer = undefined
      if (away !== null && ports.now() - away > SUSPEND_GRACE_MS) suspendNow()
      if (!suspended) return ports.wake()
      suspended = false
      ports.readDirectory()
    },
    dispose: () => clearTimeout(timer),
  }
}
