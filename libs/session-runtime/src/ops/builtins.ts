/**
 * What the dispatcher answers itself: `policy.show`, `confirm.status` (only
 * for the principal that created the confirmation), the exact items an asked
 * op lists, and `OpRefusal`, the in-band refusal any handler may throw.
 * Living contract: docs/agent-control.md ("Policy and confirmations").
 */
import type { ConfirmItem, OpsDenyCode } from '@phosphor/shared/host-protocol-ops'
import type { AgentPolicy } from '@phosphor/shared/ops'
import { laneRefArg, type Judged } from './judge'
import type { OpsDispatcherDeps } from './ports'
import type { OpHandler, OpsBinding } from './types'

/** Thrown by a handler to answer `{status:'denied', code, text}` instead of an error. */
export class OpRefusal extends Error {
  constructor(
    readonly code: OpsDenyCode,
    text: string,
  ) {
    super(text)
    this.name = 'OpRefusal'
  }
}

function describePolicy(policy: AgentPolicy, changedOutside: boolean): string {
  const lines = [
    `Agent control: ${policy.agentControl}.`,
    `Other machines’ agents: ${policy.machineOps}.`,
  ]
  const tiers = Object.entries(policy.tiers ?? {})
  if (tiers.length > 0) lines.push(`Tiers: ${tiers.map(([t, d]) => `${t} ${d}`).join(', ')}.`)
  const ops = Object.entries(policy.ops ?? {})
  if (ops.length > 0) lines.push(`Operations: ${ops.map(([o, d]) => `${o} ${d}`).join(', ')}.`)
  if (changedOutside)
    lines.push('The policy was changed outside Phosphor; the stricter setting applies.')
  return lines.join('\n')
}

export function builtinHandlers(
  binding: Pick<OpsBinding, 'policy'>,
  deps: Pick<OpsDispatcherDeps, 'confirms'>,
): Readonly<Record<string, OpHandler>> {
  return {
    'policy.show': async () => {
      const { policy, changedOutside } = await binding.policy.read()
      return { text: describePolicy(policy, changedOutside), data: { policy, changedOutside } }
    },
    'confirm.status': async (args, ctx) => {
      const confirmId = (args as { confirmId: string }).confirmId
      const info = await deps.confirms.status(confirmId, ctx.principal)
      if (!info)
        throw new OpRefusal('forbidden', `No confirmation ${confirmId} that you asked for.`)
      return { text: `Confirmation ${confirmId.slice(0, 8)}: ${info.state}.`, data: info }
    },
  }
}

/** Args that name what an op acts on inside its lane or machine; never looked up as lanes. */
const RESOURCE_ARGS = ['key', 'id', 'name', 'path', 'from', 'to', 'source', 'directory'] as const

/**
 * Exact ids an asked op acts on: the resolved lane (with its title), then the
 * exact resource in it. Only lane selectors are resolved as lanes; a path or
 * a name is shown as itself. An id longer than the wire's 128 characters is
 * left to the args the confirmation binds (worktree paths show as the exact path).
 */
export function confirmItems(
  binding: Pick<OpsBinding, 'machineId' | 'lanes'>,
  j: Judged,
): ConfirmItem[] {
  const a = j.args
  const item = (ids: string[], labels: string[]): ConfirmItem[] => [
    { hostId: binding.machineId, op: j.spec.name, ids, labels },
  ]
  const strings = (v: unknown[]) => v.filter((s): s is string => typeof s === 'string')
  if (j.spec.name === 'maintenance.run' && Array.isArray(a.targets)) {
    const names = strings(a.targets)
    return item(names, names)
  }
  const laneLabel = (id: string) => {
    const title = id === j.lane?.ref ? j.lane.title : binding.lanes.resolve(id)?.title
    return (title?.trim() || id).slice(0, 200)
  }
  if (Array.isArray(a.ids)) {
    const ids = strings(a.ids)
    return item(ids, ids.map(laneLabel))
  }
  if (a.all === true) return item(['all'], ['all'])
  const named = laneRefArg(j.spec, a)
  const lane = named === undefined ? [] : [j.lane?.ref ?? named]
  const resources = [...new Set(strings(RESOURCE_ARGS.map((k) => a[k])))].filter(
    (r) => r.length <= 128 && !lane.includes(r),
  )
  return item([...lane, ...resources], [...lane.map(laneLabel), ...resources])
}
