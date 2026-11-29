import { MOBILE_BRIDGE_LIMITS } from '@phosphor/shared/mobile-bridge'

/**
 * Batches allowed in flight before events coalesce (contract §3.7). With fewer unacked, a batch
 * flushes at the end of the current task: the first event after idle is never delayed and no
 * timer is used. The realm acks right after its synchronous dispatch, before paint.
 */
export const FORWARD_WINDOW = 2

export interface ForwardPorts {
  /** Posts one `events` message whose fields are pre-serialized; returns its seq (0: refused). */
  post(fields: string): number
  /** Live buffer overflow (T10): the queue was dropped; re-announce state and resync lanes. */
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
  function flush() {
    scheduled = false
    if (stopped || !queue.length || unacked.size >= window) return
    const items = queue
    queue = []
    bytes = 0
    const seq = ports.post(`"type":"events","events":[${items.join(',')}]`)
    if (seq) unacked.add(seq)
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
      bytes += item.length
      // Only a realm that is behind accumulates; one large event with credit left just streams.
      if (unacked.size >= window && bytes > MOBILE_BRIDGE_LIMITS.liveEventBytes) {
        queue = []
        bytes = 0
        ports.overflow()
        return
      }
      queue.push(item)
      schedule()
    },
    /** Credit only: the realm has applied this batch. */
    ack(seq: number): boolean {
      if (!unacked.delete(seq)) return false
      schedule()
      return true
    },
    pending: () => ({ unacked: unacked.size, queued: queue.length }),
    stop() {
      stopped = true
      queue = []
      unacked.clear()
    },
  }
}
export type Forwarder = ReturnType<typeof createForwarder>
