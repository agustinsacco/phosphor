import { MOBILE_BRIDGE_LIMITS } from '@phosphor/shared/mobile-bridge'
import { utf8Length } from './wire'

/**
 * Batches allowed in flight before events coalesce (contract §3.7). With fewer unacked, a batch
 * flushes at the end of the current task: the first event after idle is never delayed and no
 * timer is used. The realm acks right after its synchronous dispatch, before paint.
 */
export const FORWARD_WINDOW = 2
/** No ack for this long: the renderer stalled (STATE.md). Credit resets and lanes resync. */
export const FORWARD_STALL_MS = 10_000

export interface ForwardPorts {
  /** Posts one `events` message whose fields are pre-serialized; returns its seq (0: refused). */
  post(fields: string): number
  /** Events were lost (overflow, refusal, stall): re-announce state and resync lanes (T10). */
  overflow(): void
  window?: number
}

/** Event forwarding for one document: each payload is JSON-encoded exactly once, at emit. */
export function createForwarder(ports: ForwardPorts) {
  const window = ports.window ?? FORWARD_WINDOW
  const unacked = new Set<number>()
  let queue: string[] = []
  let bytes = 0
  let scheduled = false
  let stopped = false
  let stall: ReturnType<typeof setTimeout> | undefined
  function freeCredit() {
    unacked.clear()
    clearTimeout(stall)
    stall = undefined
  }
  /** Queued events are dropped; credit stays with the batches still in flight. */
  function lost() {
    queue = []
    bytes = 0
    ports.overflow()
  }
  /** No ack in time: the batches in flight are written off with their credit. */
  function stalled() {
    freeCredit()
    lost()
  }
  function armStall() {
    clearTimeout(stall)
    stall = unacked.size ? setTimeout(stalled, FORWARD_STALL_MS) : undefined
  }
  function flush() {
    scheduled = false
    if (stopped || !queue.length || unacked.size >= window) return
    const items = queue
    queue = []
    bytes = 0
    const seq = ports.post(`"type":"events","events":[${items.join(',')}]`)
    if (!seq) return lost()
    unacked.add(seq)
    armStall()
  }
  function schedule() {
    if (scheduled || unacked.size >= window) return
    scheduled = true
    queueMicrotask(flush)
  }
  return {
    enqueue(topic: string, args: readonly unknown[]) {
      if (stopped) return
      const item = `{"topic":${JSON.stringify(topic)},"args":${JSON.stringify(args)}}`
      bytes += utf8Length(item)
      // Only a realm that is behind accumulates; one large event with credit left just streams.
      if (unacked.size >= window && bytes > MOBILE_BRIDGE_LIMITS.liveEventBytes) return lost()
      queue.push(item)
      schedule()
    },
    /** Credit only: the realm has applied this batch. */
    ack(seq: number): boolean {
      if (!unacked.delete(seq)) return false
      armStall()
      schedule()
      return true
    },
    /**
     * A fence: the old epoch's acks are refused, so its credits are freed. Batches already
     * posted arrive before the control that installs the new epoch; queued events flush after
     * it, in order, so nothing is lost and no resync is needed. The document's seq continues.
     */
    reset() {
      freeCredit()
      schedule()
    },
    pending: () => ({ unacked: unacked.size, queued: queue.length }),
    stop() {
      stopped = true
      queue = []
      freeCredit()
    },
  }
}
export type Forwarder = ReturnType<typeof createForwarder>
