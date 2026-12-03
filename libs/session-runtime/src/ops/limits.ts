/**
 * Agent op limits: ops per minute per principal, agent-created lanes per ten
 * minutes across the machine, how deep agent-created lanes may nest, and
 * `machine.exec`'s own minute window and running slots.
 * In memory, per owner process: a restart forgets the windows, which only
 * ever loosens a limit for one window. Surfaces are never limited.
 * Living contract: docs/agent-control.md ("Policy and confirmations").
 */
import { AGENT_POLICY_DEFAULT, type AgentPolicy, type OpTier } from '@phosphor/shared/ops'
import type { PolicyVerdict } from './policy'

/** Ops that start a lane; they count toward `lanesPer10Min` when an agent runs them. */
export const LANE_CREATING_OPS: ReadonlySet<string> = new Set([
  'lane.create',
  'lane.fork',
  'lane.clone',
  'routine.run',
])

/** `machine.exec`: runs a minute per principal, and commands running at once per principal and per owner. */
export const EXEC_LIMITS = { perMinute: 20, perPrincipal: 1, perOwner: 4 } as const

export type EffectiveLimits = Required<NonNullable<AgentPolicy['limits']>>

const MINUTE_MS = 60_000
const LANE_WINDOW_MS = 10 * MINUTE_MS

export function effectiveLimits(policy: AgentPolicy): EffectiveLimits {
  const fallback = AGENT_POLICY_DEFAULT.limits ?? {}
  return {
    lanesPer10Min: policy.limits?.lanesPer10Min ?? fallback.lanesPer10Min ?? 10,
    lineageDepth: policy.limits?.lineageDepth ?? fallback.lineageDepth ?? 2,
    opsPerMinute: policy.limits?.opsPerMinute ?? fallback.opsPerMinute ?? 120,
  }
}

export interface LimitCheck {
  /** `principalKey` of the caller. */
  readonly key: string
  readonly op: string
  readonly tier: OpTier
  /** Depth of agent-created lanes above the asking lane; null when the caller has no lane here. */
  readonly lineage: number | null
  readonly limits: EffectiveLimits
}

export interface OpLimits {
  /** Counts the op toward the caller's minute; a denial is not counted. */
  admit(check: LimitCheck): Extract<PolicyVerdict, { kind: 'deny' }> | null
  /** An agent op created a lane: count it toward the machine's ten-minute window. */
  laneCreated(): void
  /** A running `machine.exec` slot for `key`: its release, or why there is none. */
  execSlot(key: string): (() => void) | { readonly code: 'busy'; readonly text: string }
}

const limited = (text: string): Extract<PolicyVerdict, { kind: 'deny' }> => ({
  kind: 'deny',
  code: 'limit',
  decision: 'denied-limit',
  text,
})

/** Drops stamps older than the window and returns how many remain. */
function prune(stamps: number[], now: number, windowMs: number): number {
  let drop = 0
  while (drop < stamps.length && stamps[drop]! <= now - windowMs) drop++
  stamps.splice(0, drop)
  return stamps.length
}

/** Commands running now, by principal key; a release frees its slot once. */
function createExecSlots(): OpLimits['execSlot'] {
  const running = new Map<string, number>()
  let total = 0
  return (key) => {
    if ((running.get(key) ?? 0) >= EXEC_LIMITS.perPrincipal)
      return {
        code: 'busy',
        text: 'A machine exec from this caller is still running; wait for it or cancel its job.',
      }
    if (total >= EXEC_LIMITS.perOwner)
      return {
        code: 'busy',
        text: `This machine is already running ${EXEC_LIMITS.perOwner} machine exec commands; try again shortly.`,
      }
    running.set(key, (running.get(key) ?? 0) + 1)
    total++
    let held = true
    return () => {
      if (!held) return
      held = false
      total--
      const left = (running.get(key) ?? 1) - 1
      if (left > 0) running.set(key, left)
      else running.delete(key)
    }
  }
}

export function createOpLimits(now: () => number = Date.now): OpLimits {
  const perPrincipal = new Map<string, number[]>()
  const execs = new Map<string, number[]>()
  const lanes: number[] = []
  return {
    admit(check) {
      const at = now()
      const stamps = perPrincipal.get(check.key) ?? []
      if (prune(stamps, at, MINUTE_MS) >= check.limits.opsPerMinute)
        return limited(
          `Too many Phosphor operations; at most ${check.limits.opsPerMinute} a minute.`,
        )
      const exec = check.op === 'machine.exec' ? (execs.get(check.key) ?? []) : null
      if (exec && prune(exec, at, MINUTE_MS) >= EXEC_LIMITS.perMinute)
        return limited(`Too many machine exec calls; at most ${EXEC_LIMITS.perMinute} a minute.`)
      if (
        check.tier === 'create' &&
        check.lineage !== null &&
        check.lineage >= check.limits.lineageDepth
      )
        return limited(
          `This lane was started by an agent ${check.lineage} levels deep; it cannot start more work.`,
        )
      if (
        LANE_CREATING_OPS.has(check.op) &&
        prune(lanes, at, LANE_WINDOW_MS) >= check.limits.lanesPer10Min
      )
        return limited(
          `Agents started ${check.limits.lanesPer10Min} lanes on this machine in the last 10 minutes; wait before starting more.`,
        )
      stamps.push(at)
      perPrincipal.set(check.key, stamps)
      if (exec) execs.set(check.key, [...exec, at])
      return null
    },
    laneCreated() {
      lanes.push(now())
    },
    execSlot: createExecSlots(),
  }
}
