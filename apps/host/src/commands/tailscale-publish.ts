import { EXIT } from '../checks'
import { loadHostConfig } from '../config/load'
import { inspectTailscale, tailscalePorts } from '../machine/tailscale'
import type { ReachOutcome } from '../ops/handlers'
import type { RunContext } from './run'
import { runTailscale, type WriteOptions } from './tailscale'

export type PublishContext = Pick<
  RunContext,
  'configPath' | 'uid' | 'env' | 'platform' | 'heartbeat'
> & {
  /** The account the Host runs as; Linux needs it as Tailscale's operator. */
  user?: string
}

/**
 * `machine.reach`: setup's Tailscale step for the running Host's bound `port`
 * (`phosphor tailscale enable`, with its lock and, on Linux, operator check),
 * then the route as it reads back.
 */
export async function publishRoute(
  context: PublishContext,
  port: number,
  open?: WriteOptions['open'],
): Promise<ReachOutcome> {
  const ports = context.heartbeat?.readinessPorts ?? tailscalePorts
  const outcome = await runTailscale(context, 'enable', ports, { port, open, user: context.user })
  const loaded = await loadHostConfig(context.configPath, context.uid)
  if (!loaded.ok) return { ...outcome, state: 'unknown', endpoint: null }
  const config = { ...loaded.config, api: { ...loaded.config.api, port } }
  const after = await inspectTailscale(config, context.env, context.platform, ports)
  return { ...outcome, state: after.state, endpoint: after.endpoint }
}

/**
 * The listener with its publishes as in-flight work: `stop` refuses new ones,
 * tells one not yet at its write that the listener is closing, and waits for
 * one already writing before it closes the listener.
 */
export function guardPublishes<A extends { boundPort(): number | null; stop(): Promise<void> }>(
  api: A,
) {
  let closing = false
  const inFlight = new Set<Promise<unknown>>()
  const open = () => !closing
  return {
    ...api,
    async publish(
      work: (port: number, open: () => boolean) => Promise<ReachOutcome>,
    ): Promise<ReachOutcome> {
      if (closing)
        return {
          exitCode: EXIT.tempfail,
          message: 'This machine is shutting down.',
          state: 'unknown',
          endpoint: null,
        }
      const port = api.boundPort()
      if (port === null)
        return {
          exitCode: EXIT.unavailable,
          message: 'This machine is not listening for other devices yet. Try again in a moment.',
          state: 'unknown',
          endpoint: null,
          retry: true,
        }
      const running = work(port, open)
      inFlight.add(running)
      try {
        return await running
      } finally {
        inFlight.delete(running)
      }
    },
    stop(): Promise<void> {
      closing = true
      // Synchronous when idle, so teardown's stops still start together.
      if (inFlight.size === 0) return api.stop()
      return Promise.allSettled([...inFlight]).then(() => api.stop())
    },
  }
}
