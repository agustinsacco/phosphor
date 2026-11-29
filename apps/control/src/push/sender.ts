import type { NativePushKind, NativePushRegistration } from '@phosphor/shared/control-api'
import { createApnsProvider, type ApnsPorts, type ProviderOutcome } from './apns'
import type { NativePushConfig } from './config'
import { createFcmProvider, type FcmPorts } from './fcm'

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

/** Deliveries in flight at once for one notify (at most 20 targets). */
const CONCURRENCY = 8

/**
 * The configured providers behind one sender. A platform without credentials counts its
 * targets as failed; with neither, the sender is unconfigured and notify sends nothing.
 */
export function createNativePushSender(
  config: NativePushConfig,
  ports: Omit<ApnsPorts, 'origins'> &
    Omit<FcmPorts, 'endpoints'> & {
      apnsOrigins?: ApnsPorts['origins']
      fcmEndpoints?: FcmPorts['endpoints']
    },
): NativePushSender & { close(): void } {
  const apns = config.apns
    ? createApnsProvider(config.apns, { ...ports, origins: ports.apnsOrigins })
    : null
  const fcm = config.fcm
    ? createFcmProvider(config.fcm, { ...ports, endpoints: ports.fcmEndpoints })
    : null
  const deliver = (target: NativePushTarget, kind: NativePushKind): Promise<ProviderOutcome> => {
    const provider = target.registration.platform === 'apns' ? apns : fcm
    return provider
      ? provider.send(target, kind).catch(() => 'failed' as const)
      : Promise.resolve('failed')
  }
  return {
    configured: Boolean(apns || fcm),
    async send(targets, kind) {
      const outcomes: ProviderOutcome[] = new Array<ProviderOutcome>(targets.length)
      let next = 0
      const worker = async () => {
        while (next < targets.length) {
          const index = next++
          outcomes[index] = await deliver(targets[index]!, kind)
        }
      }
      await Promise.all(Array.from({ length: Math.min(CONCURRENCY, targets.length) }, worker))
      return {
        sent: outcomes.filter((outcome) => outcome === 'sent').length,
        failed: outcomes.filter((outcome) => outcome !== 'sent').length,
        rejected: targets.filter((_, index) => outcomes[index] === 'gone'),
      }
    },
    close: () => apns?.close(),
  }
}
