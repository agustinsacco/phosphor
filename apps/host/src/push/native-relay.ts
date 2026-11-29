import { randomBytes } from 'node:crypto'
import {
  NATIVE_PUSH_KINDS,
  type NativePushKind,
  type NativePushNotifyRequest,
  type NativePushNotifyResponse,
} from '@phosphor/shared/control-api'
import type { LanesTopic } from '../lanes/stream'
import { ControlFailure } from '../control/client'

export const NATIVE_RELAY_LIMITS = {
  /** Lanes waiting to notify; past it the oldest waiting one is dropped. */
  queue: 32,
  /** One retry, same reference, after a transport or 5xx failure: control deduplicates. */
  retryMs: 5_000,
  /** Control has no push credentials or no relay route: ask again after this long. */
  pauseMs: 3_600_000,
}

export interface NativeRelayOptions {
  lanesTopic: Pick<LanesTopic, 'listen'>
  notify(body: NativePushNotifyRequest, signal: AbortSignal): Promise<NativePushNotifyResponse>
  now?: () => number
  random?: (size: number) => Uint8Array
  log(event: string, fields: Record<string, string | number>): void
  limits?: Partial<typeof NATIVE_RELAY_LIMITS>
}

interface Job {
  laneId: string
  kind: NativePushKind
  ref: string
  attempt: number
}

const isKind = (kind: string): kind is NativePushKind =>
  (NATIVE_PUSH_KINDS as readonly string[]).includes(kind)

/** Worth one more try with the same reference; anything else is final. */
const retryable = (error: unknown) =>
  error instanceof ControlFailure &&
  ['offline', 'unavailable', 'too-many-requests'].includes(error.code)

/** A control without the relay route pauses like one without credentials; a blip retries once. */
function afterFailure(job: Job, error: unknown): 'pause' | 'retry' | 'drop' {
  if (error instanceof ControlFailure && error.code === 'not-found') return 'pause'
  return job.attempt === 0 && retryable(error) ? 'retry' : 'drop'
}

/** A newer attention for a lane replaces its waiting one. False when the oldest was dropped. */
function queueJob(queue: Job[], job: Job, limit: number): boolean {
  const same = queue.findIndex((queued) => queued.laneId === job.laneId)
  let kept = true
  if (same >= 0) queue.splice(same, 1)
  else if (queue.length >= limit) {
    queue.shift()
    kept = false
  }
  queue.push(job)
  return kept
}

/**
 * Tells control when a lane needs its owner, so control can alert the owner's phones.
 * Only a kind and a fresh random reference leave the Host; the lane id stays here and is
 * used only to let a newer attention replace a waiting one. Sends one at a time, never
 * inside the lane's publication, and pauses when control has nothing to deliver with.
 */
export function createNativePushRelay(options: NativeRelayOptions) {
  const limits = { ...NATIVE_RELAY_LIMITS, ...options.limits }
  const now = options.now ?? Date.now
  const random = options.random ?? randomBytes
  const queue: Job[] = []
  let busy = false
  let pausedUntil = 0
  let closed = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const abort = new AbortController()

  const enqueue = (job: Job) => {
    if (!queueJob(queue, job, limits.queue)) options.log('push.native.dropped', { reason: 'queue' })
  }
  function pause() {
    pausedUntil = now() + limits.pauseMs
    queue.length = 0
  }
  function settle(job: Job, error: unknown) {
    const next = afterFailure(job, error)
    if (next === 'pause') {
      options.log('push.native.unconfigured', { reason: 'not-found' })
      return pause()
    }
    const reason = error instanceof ControlFailure ? error.code : 'error'
    if (next === 'drop') return options.log('push.native.failed', { reason })
    timer = setTimeout(() => {
      timer = undefined
      enqueue({ ...job, attempt: 1 })
      pump()
    }, limits.retryMs)
    timer.unref?.()
  }
  async function send(job: Job) {
    try {
      const answer = await options.notify({ v: 1, kind: job.kind, ref: job.ref }, abort.signal)
      if (answer.outcome === 'unconfigured') {
        options.log('push.native.unconfigured', { reason: 'control' })
        return pause()
      }
      options.log('push.native.notify', {
        outcome: answer.outcome,
        sent: answer.sent,
        failed: answer.failed,
      })
    } catch (error) {
      if (!closed) settle(job, error)
    }
  }
  function pump() {
    if (busy || closed) return
    const job = queue.shift()
    if (!job) return
    busy = true
    void send(job).finally(() => {
      busy = false
      pump()
    })
  }
  const off = options.lanesTopic.listen((frame) => {
    // Called inside the lane's publication: only queue, never wait.
    if (closed || frame?.type !== 'attention' || !isKind(frame.event.kind)) return
    if (now() < pausedUntil) return
    const ref = Buffer.from(random(16)).toString('base64url')
    enqueue({ laneId: frame.event.laneId, kind: frame.event.kind, ref, attempt: 0 })
    queueMicrotask(pump)
  })
  return {
    pending: () => queue.length + (busy ? 1 : 0),
    close() {
      closed = true
      off()
      clearTimeout(timer)
      queue.length = 0
      abort.abort()
    },
  }
}
export type NativePushRelay = ReturnType<typeof createNativePushRelay>
