import { loadHostConfig } from '../config/load'
import type { HostConfigV1 } from '../config/schema'
import { inspectTailscale, tailscalePorts, type TailscaleInspection } from '../machine/tailscale'
import { createRouteRepair, routeRepairAllowed } from '../machine/tailscale-repair'
import type { ReachOutcome } from '../ops/handlers'
import type { HostClaudeAccounts } from '../providers/accounts'
import type { RunContext } from './run'
import { runReadiness } from './run-administration'
import { runTailscale } from './tailscale'

export type RunReadinessContext = Pick<
  RunContext,
  'configPath' | 'uid' | 'env' | 'platform' | 'heartbeat' | 'log' | 'now'
>

/**
 * The heartbeat's readiness and endpoint. A local service also adds its own
 * absent Serve route back, as `phosphor setup` does for a headless Host; a
 * headless Host never changes Tailscale here.
 */
export function createRunReadiness(
  context: RunReadinessContext,
  options: { config: HostConfigV1; accounts: HostClaudeAccounts | undefined; local: boolean },
) {
  let endpoint: string | null = null
  let routeState = ''
  let found: TailscaleInspection | undefined
  const log = (event: string, fields: Record<string, unknown>) =>
    context.log?.('host', event, fields)
  const read = () =>
    runReadiness(options.config, context, options.accounts, (next) => {
      found = next
      endpoint = next.endpoint
      if (routeState !== next.state) {
        routeState = next.state
        log('tailscale.endpoint', { state: next.state })
      }
    })
  const repair = options.local
    ? createRouteRepair({
        allowed: () => routeRepairAllowed(context.configPath, context.uid),
        enable: () =>
          runTailscale(context, 'enable', context.heartbeat?.readinessPorts ?? tailscalePorts),
        now: context.now ?? Date.now,
        log,
      })
    : undefined
  return {
    endpoint: () => endpoint,
    async readiness() {
      const readiness = await read()
      return repair && found && (await repair(found)) ? read() : readiness
    },
  }
}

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
