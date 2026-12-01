import type { IpcInvokeMap } from '@phosphor/shared/ipc'
import { MOBILE_BRIDGE_LIMITS, type DeviceEffect } from '@phosphor/shared/mobile-bridge'
import type { ApprovalReview } from './approvals'
import type { NativeMessage, RealmWire } from './wire'

export const NOT_SENT = 'Not sent: the phone was offline or in the background.'
export const UNKNOWN = 'Not confirmed. Check the lane before retrying.'

export interface Call {
  channel: string
  args: unknown[]
  /** Sent as `approval.review` of its reference instead of an invoke. */
  review?: ApprovalReview
  /** Sent as this `device.effect` instead of an invoke (the `device` port). */
  effect?: DeviceEffect
  resolve(value: unknown): void
  reject(error: Error): void
}
type Result = Extract<NativeMessage, { type: 'result' }>

/** A failed `pi:command` answers as pi would, so the chat shows it (as the remote adapter does). */
function piFailure(args: unknown[], error: string) {
  const command = args[1] as IpcInvokeMap['pi:command']['args'][1]
  return { type: 'response', command: command.type, id: command.id, success: false, error }
}

/** Settle as a failure: a `pi:command` resolves pi's failure response, the rest reject. */
export function fail(call: Call, message: string): void {
  if (call.channel === 'pi:command') call.resolve(piFailure(call.args, message))
  else call.reject(new Error(message))
}

/**
 * The page's outstanding invokes. At most `MOBILE_BRIDGE_LIMITS.calls` cross at once; the rest
 * wait here, in order. A fence never resends anything; only an admitted share-sheet reply survives lifecycle.
 */
export function createCalls(wire: RealmWire, adopt: (call: Call, value: unknown) => unknown) {
  const queued: Call[] = []
  const inFlight = new Map<number, Call>()
  // Before the broker's `ready` reply calls wait; while away (background, revoked) they fail.
  let state: 'waiting' | 'open' | 'away' = 'waiting'
  let refusal = NOT_SENT

  function pump() {
    while (state === 'open' && queued.length && inFlight.size < MOBILE_BRIDGE_LIMITS.calls) {
      const call = queued.shift()!
      try {
        const seq = call.review
          ? wire.send({ type: 'approval.review', ref: call.review.ref })
          : call.effect
            ? wire.send({ type: 'device.effect', effect: call.effect })
            : wire.send({ type: 'invoke', channel: call.channel, args: call.args as never })
        inFlight.set(seq, call)
      } catch (error) {
        fail(call, (error as Error).message)
      }
    }
  }

  return {
    /** Admit calls (the broker answered `ready`, or came back to the foreground). */
    open() {
      state = 'open'
      pump()
    },
    add(call: Call) {
      if (state === 'away') return fail(call, refusal)
      queued.push(call)
      pump()
    },
    settle(message: Result) {
      const call = inFlight.get(message.replyTo)
      if (!call) return
      inFlight.delete(message.replyTo)
      if (message.status !== 'ok') fail(call, message.message)
      else
        try {
          call.resolve(adopt(call, message.value))
        } catch (error) {
          call.reject(error as Error)
        }
      pump()
    },
    /** Dispatched calls become unknown, queued ones not sent; `reopen` decides what follows. */
    fence(reopen: boolean, dispatched = UNKNOWN, waiting = NOT_SENT, keepShareSheet = false) {
      state = reopen ? 'open' : 'away'
      refusal = waiting
      for (const [seq, call] of inFlight) {
        if (keepShareSheet && call.effect?.kind === 'save') continue
        inFlight.delete(seq)
        fail(call, dispatched)
      }
      for (const call of queued.splice(0)) fail(call, waiting)
    },
  }
}
