import { userInfo } from 'node:os'
import { EXIT } from '../checks'
import { loadHostConfig } from '../config/load'
import {
  inspectTailscale,
  operatorFix,
  tailscaleOperatorIs,
  tailscalePorts,
} from '../machine/tailscale'
import type { ReachOutcome } from '../ops/handlers'
import type { RunContext } from './run'
import { runTailscale } from './tailscale'

export type PublishContext = Pick<
  RunContext,
  'configPath' | 'uid' | 'env' | 'platform' | 'heartbeat'
> & {
  /** The account the Host runs as; Linux needs it as Tailscale's operator. */
  user?: string
}

/**
 * Setup's Tailscale step for the running Host: on Linux the operator check,
 * then `phosphor tailscale enable` for the listener's bound `port`, then the
 * route as it reads back. Used once after a sign-in enrollment and by `machine.reach`.
 */
export async function publishRoute(context: PublishContext, port: number): Promise<ReachOutcome> {
  const ports = context.heartbeat?.readinessPorts ?? tailscalePorts
  const loaded = await loadHostConfig(context.configPath, context.uid)
  if (!loaded.ok)
    return {
      exitCode: EXIT.config,
      message: 'Config is not usable. Run phosphor setup to check it.',
      state: 'unknown',
      endpoint: null,
    }
  const config = { ...loaded.config, api: { ...loaded.config.api, port } }
  const inspect = () => inspectTailscale(config, context.env, context.platform, ports)
  const before = await inspect()
  if (context.platform === 'linux' && before.executable && before.state === 'absent') {
    const user = context.user ?? userInfo().username
    const operator = await tailscaleOperatorIs(
      before.executable,
      user,
      config,
      context.env,
      context.platform,
      ports.probe,
    )
    if (!operator)
      return {
        exitCode: EXIT.tempfail,
        message: operatorFix(user),
        state: 'absent',
        endpoint: null,
      }
  }
  const outcome = await runTailscale(context, 'enable', ports, { port })
  const after = await inspect()
  return { ...outcome, state: after.state, endpoint: after.endpoint }
}

/**
 * Signing in is the consent `phosphor setup` is on a headless Host: after a
 * successful in-process enrollment, publish once, when the listener that
 * enrollment opens is bound, at its port. A Host that starts already enrolled
 * never publishes on its own.
 */
export function createEnrollPublish(publish: (port: number) => void) {
  let pending = false
  return {
    enrolled(result: unknown) {
      if (
        typeof result === 'object' &&
        result !== null &&
        'exitCode' in result &&
        result.exitCode === EXIT.ok
      )
        pending = true
    },
    listening(port: number) {
      if (!pending) return
      pending = false
      publish(port)
    },
  }
}
