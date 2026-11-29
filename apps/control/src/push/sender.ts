import type { NativePushKind, NativePushRegistration } from '@phosphor/shared/control-api'

/** One device a notify reaches: its client and the token it registered. */
export interface NativePushTarget {
  readonly clientId: string
  readonly registration: NativePushRegistration
  /** The notify's reference: the provider's collapse id, never a lane id. */
  readonly ref: string
}

export interface NativePushDelivery {
  readonly sent: number
  /** Not delivered: a provider refused, timed out, or this platform has no credentials. */
  readonly failed: number
  /** The provider says these tokens are gone; control forgets each exact token. */
  readonly rejected: readonly NativePushTarget[]
}

/**
 * Delivers one generic alert to each target. Implementations bound their own time and
 * concurrency, never throw for one target's failure, and log no token.
 */
export interface NativePushSender {
  /** At least one provider has credentials; false means notify answers `unconfigured`. */
  readonly configured: boolean
  send(targets: readonly NativePushTarget[], kind: NativePushKind): Promise<NativePushDelivery>
}

/** The default: no credentials, so nothing is ever sent and nothing claims it was. */
export const unconfiguredPushSender: NativePushSender = {
  configured: false,
  send: async (targets) => ({ sent: 0, failed: targets.length, rejected: [] }),
}
