import { loadHostConfig } from '../config/load'
import { inspectTailscale, tailscalePorts } from '../machine/tailscale'
import type { ReachOutcome } from '../ops/handlers'
import type { RunContext } from './run'
import { runTailscale } from './tailscale'

/** `machine.reach`: the same enable as `phosphor tailscale enable`, then the route as it reads back. */
export async function runReach(
  context: Pick<RunContext, 'configPath' | 'uid' | 'env' | 'platform' | 'heartbeat'>,
): Promise<ReachOutcome> {
  const ports = context.heartbeat?.readinessPorts ?? tailscalePorts
  const outcome = await runTailscale(context, 'enable', ports)
  const loaded = await loadHostConfig(context.configPath, context.uid)
  if (!loaded.ok) return { ...outcome, state: 'unknown', endpoint: null }
  const found = await inspectTailscale(loaded.config, context.env, context.platform, ports)
  return { ...outcome, state: found.state, endpoint: found.endpoint }
}
