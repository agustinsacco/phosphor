/**
 * One iOS Live Activity summarising lanes across machines: how many are running
 * and how many wait for you. Counts only: the lock screen and Dynamic Island are
 * visible to anyone holding the phone, so no lane titles, machines or text, and
 * no buttons. Tapping opens the app. The app starts and updates it locally while
 * in the foreground; there is no ActivityKit push, so the activity is marked
 * stale soon after the app stops updating it.
 */
export interface LaneActivityProps {
  running: number
  waiting: number
}

export interface ActivityHandle {
  update(props: LaneActivityProps, staleDate?: Date): Promise<void>
  end(props?: LaneActivityProps): Promise<void>
}
export interface LiveActivityPorts {
  /** iOS with Live Activities allowed in Settings; false elsewhere. */
  supported(): boolean
  start(props: LaneActivityProps, url: string, staleDate: Date): ActivityHandle
  existing(): ActivityHandle[]
  foreground(): boolean
  now(): number
}

export const STALE_AFTER_MS = 15 * 60_000
const MAX_COUNT = 999

const clamp = (value: number) =>
  Number.isInteger(value) && value > 0 ? Math.min(value, MAX_COUNT) : 0

export function createLaneActivity(ports: LiveActivityPorts) {
  let handle: ActivityHandle | null = null
  let shown: LaneActivityProps | null = null
  let adopted = false
  const stale = () => new Date(ports.now() + STALE_AFTER_MS)
  const swallow = (run: Promise<void>) => void run.catch(() => undefined)

  /** Activities left over from an earlier process cannot be trusted: end them. */
  function adoptOrphans() {
    if (adopted) return
    adopted = true
    for (const orphan of ports.existing()) swallow(orphan.end())
  }

  return {
    /** Call with the latest totals; the app decides when (foreground projections). */
    show(totals: LaneActivityProps, enabled: boolean): void {
      if (!ports.supported()) return
      adoptOrphans()
      const props = { running: clamp(totals.running), waiting: clamp(totals.waiting) }
      const empty = props.running === 0 && props.waiting === 0
      if (!enabled || empty) {
        if (handle) swallow(handle.end(props))
        handle = null
        shown = null
        return
      }
      if (handle) {
        if (shown?.running === props.running && shown.waiting === props.waiting) return
        swallow(handle.update(props, stale()))
        shown = props
        return
      }
      // ActivityKit only starts activities for a foreground app.
      if (!ports.foreground()) return
      try {
        handle = ports.start(props, 'phosphor://', stale())
        shown = props
      } catch {
        handle = null
      }
    },
    end(): void {
      if (handle) swallow(handle.end())
      handle = null
      shown = null
    },
  }
}
