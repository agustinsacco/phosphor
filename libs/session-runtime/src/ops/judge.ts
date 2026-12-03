/**
 * The admission half of the dispatcher's pipeline: resolve the op's spec, args,
 * target lane, tier and scope, then refuse it (kill switch, never tier, gaps,
 * surface checks, reason, user-off, busy, limits) before any confirmation
 * lookup. Pure over the binding's reads; no handler runs here.
 * Living contract: docs/agent-control.md ("Policy and confirmations").
 */
import type { OpsDenyCode, OpsRunRequest } from '@phosphor/shared/host-protocol-ops'
import type { CatalogSpec } from '@phosphor/shared/ops-catalog'
import type {
  AgentPolicy,
  AuditDecision,
  OpArgs,
  OpFacts,
  OpContext,
  OpScope,
  OpTier,
} from '@phosphor/shared/ops'
import { effectiveLimits, type OpLimits } from './limits'
import { gateVerdict, type PolicyCheck, type PolicyVerdict } from './policy'
import {
  askingLane,
  authenticatedLane,
  governedAs,
  MESSAGE_SENDER_REQUIRED,
  principalKey,
  type GovernedAs,
} from './principals'
import type { OpsDispatcherDeps } from './ports'
import { withSelfDefault } from './self-default'
import type { LaneFacts, OpPrincipal, OpsBinding } from './types'

/** An op the pipeline has resolved and may still refuse. */
export interface Judged {
  readonly principal: OpPrincipal
  readonly request: OpsRunRequest
  readonly spec: CatalogSpec
  readonly args: OpArgs
  readonly tier: OpTier
  readonly scope: OpScope
  readonly governed: GovernedAs
  readonly key: string
  /** The op targets the asking lane itself. */
  readonly self: boolean
  readonly createdByAsking?: true
  readonly lane?: LaneFacts
  readonly askingLane?: string
  readonly askingTitle?: string
  readonly policy: AgentPolicy
}

/** An in-band refusal; `decision` is set when the refusal is a policy outcome worth an audit row. */
export interface Refusal {
  readonly code: OpsDenyCode
  readonly text: string
  readonly decision?: AuditDecision
}

/** An asked op in a run no one watches: nobody can approve it. */
export function unattendedRefusal(op: string): Refusal {
  return {
    code: 'unattended',
    decision: 'denied-unattended',
    text: `${op} needs the user’s approval, and no one is watching this run.`,
  }
}

/** Ops the dispatcher serves itself, whatever the binding's handlers hold. */
export const DISPATCHER_OPS: ReadonlySet<string> = new Set(['policy.show', 'confirm.status'])

/** A surface changing another lane's conversation never takes control from the client that has it. */
const CONVERSATION_OPS: ReadonlySet<string> = new Set([
  'lane.jump',
  'lane.rewind',
  'lane.label',
  'lane.fork',
  'lane.clone',
  'lane.reload',
  'contextFiles.set',
  'mcp.lane',
])

/** Allowed on another lane while its turn runs: harmless marks. */
const BUSY_EXEMPT: ReadonlySet<string> = new Set([
  'lane.rename',
  'lane.pin',
  'lane.marker',
  'lane.markRead',
])

const CONTEXT_FILE_NAMES: Readonly<Record<string, string>> = {
  agents: 'AGENTS.md',
  claude: 'CLAUDE.md',
}

function resolveSpecValue<T extends string>(
  value: T | ((a: OpArgs, c: OpContext) => T),
  args: OpArgs,
  context: OpContext,
): T {
  return typeof value === 'function' ? value(args, context) : value
}

/** The declared selector wins even when omitted; a revision is never a lane. */
export function laneRefArg(spec: Pick<CatalogSpec, 'laneArg'>, args: OpArgs): string | undefined {
  const named = spec.laneArg ? args[spec.laneArg] : (args.ref ?? args.lane)
  return typeof named === 'string' ? named : undefined
}

/** Where the asker puts its reason: the tool's field, the CLI's flag, or either for another machine. */
export function reasonNeeded(principal: OpPrincipal): string {
  if (principal.kind === 'agent') return 'Add a short reason in the phosphor tool’s reason field.'
  if (principal.kind === 'local') return 'Add a short reason with --reason "<why>".'
  return 'Add a short reason: the phosphor tool’s reason field, or --reason on the command line.'
}

/** Names the machine checked; a lane elsewhere needs its qualified ref or `--host`. */
function noLaneText(ref: string, machineId: string | null): string {
  const here = machineId ? `this machine (${machineId})` : 'this machine'
  return `No lane ${ref} on ${here}. For a lane on another machine, use its qualified ref host:<machine>/lane:<id> or add --host <machine>; phosphor lane list --host <machine> lists its lanes.`
}

export function resolveTarget(
  binding: Pick<OpsBinding, 'lanes' | 'machineId'>,
  principal: OpPrincipal,
  spec: CatalogSpec,
  args: OpArgs,
  facts: OpFacts | undefined,
  discovered?: LaneFacts | null,
): { readonly self: boolean; readonly lane?: LaneFacts } | Refusal {
  const ref = laneRefArg(spec, args)
  const withFacts = (lane: LaneFacts) => (facts ? { ...lane, facts } : lane)
  if (principal.kind === 'agent' && ref === undefined) {
    const own = binding.lanes.resolve(principal.laneRef)
    if (!own && spec.selfDefault)
      return {
        code: 'bad-request',
        text: 'Cannot resolve the asking lane; name a lane explicitly.',
      }
    return own ? { self: true, lane: withFacts(own) } : { self: true }
  }
  if (ref === undefined) return { self: false }
  const lane = binding.lanes.resolve(ref) ?? discovered
  if (!lane) return { code: 'bad-request', text: noLaneText(ref, binding.machineId) }
  const self =
    lane.ref === authenticatedLane(principal) ||
    (principal.kind === 'agent' &&
      lane.sessionId !== null &&
      lane.sessionId === principal.sessionId)
  return self ? { self, lane: withFacts(lane) } : { self, lane }
}

export function judgeOp(
  binding: Pick<OpsBinding, 'lanes'>,
  input: {
    readonly principal: OpPrincipal
    readonly request: OpsRunRequest
    readonly spec: CatalogSpec
    readonly target: { readonly self: boolean; readonly lane?: LaneFacts }
    readonly policy: AgentPolicy
    readonly routed?: boolean
  },
): Judged {
  const { principal, spec, target, policy } = input
  const request =
    principal.kind === 'agent' ? withSelfDefault(spec, input.request, target.lane) : input.request
  const asking = askingLane(principal, request)
  const sender = spec.name === 'lane.message' ? authenticatedLane(principal) : undefined
  const context = {
    self: target.self,
    createdByAsking:
      sender !== undefined &&
      target.lane !== undefined &&
      binding.lanes.createdBy(target.lane.ref)?.creator === sender,
  }
  const own = principal.kind === 'agent' ? binding.lanes.resolve(principal.laneRef) : null
  return {
    principal,
    request,
    spec,
    args: request.args,
    tier: resolveSpecValue(spec.tier, request.args, context),
    scope: input.routed ? 'machine' : resolveSpecValue(spec.scope, request.args, context),
    governed: governedAs(principal, request),
    key: principalKey(principal),
    self: target.self,
    ...(context.createdByAsking ? { createdByAsking: true as const } : {}),
    ...(target.lane ? { lane: target.lane } : {}),
    ...(asking !== undefined ? { askingLane: asking } : {}),
    ...((own?.title ?? request.actor?.title)
      ? { askingTitle: own?.title ?? request.actor?.title }
      : {}),
    policy,
  }
}

export function policyCheck(j: Judged): PolicyCheck {
  const surfaceOnly =
    j.spec.surfaceOnly || (j.spec.name === 'routine.history' && j.args.runId !== undefined)
  return {
    op: j.spec.name,
    tier: j.tier,
    scope: j.scope,
    ...(j.spec.laneArg ? { laneArg: j.spec.laneArg } : {}),
    ...(j.spec.class ? { class: j.spec.class } : {}),
    ...(surfaceOnly ? { surfaceOnly: true as const } : {}),
    governed: j.governed,
    policy: j.policy,
  }
}

const fromVerdict = (v: Extract<PolicyVerdict, { kind: 'deny' }>): Refusal => ({
  code: v.code,
  text: v.text,
  decision: v.decision,
})

/** Gaps, missing ready flags and missing handlers answer `unsupported`. */
export function availability(
  binding: Pick<OpsBinding, 'gaps' | 'flags' | 'handlers'>,
  spec: CatalogSpec,
): Refusal | null {
  const gap = binding.gaps[spec.name]
  if (gap !== undefined) return { code: 'unsupported', text: gap }
  if (spec.flag && !binding.flags.has(spec.flag))
    return {
      code: 'unsupported',
      text: `${spec.name} is unavailable on this binding: the ${spec.flag} feature is not ready. Update Phosphor or try a machine that serves it.`,
    }
  if (!DISPATCHER_OPS.has(spec.name) && !binding.handlers[spec.name])
    return {
      code: 'unsupported',
      text: `${spec.name} is unavailable on this binding: no handler is installed. Run phosphor help to see what this owner serves.`,
    }
  return null
}

function surfaceRefusal(j: Judged, deps: Pick<OpsDispatcherDeps, 'surfaceAdmits'>): Refusal | null {
  if (j.principal.kind !== 'surface') return null
  if (!deps.surfaceAdmits(j.principal, j.spec.requires ?? {}))
    return { code: 'forbidden', text: `This connection is not allowed to run ${j.spec.name}.` }
  const controller = j.lane?.controller
  if (
    j.tier !== 'read' &&
    CONVERSATION_OPS.has(j.spec.name) &&
    controller &&
    controller.clientId !== j.principal.clientId
  )
    return {
      code: 'not-controller',
      text: `${controller.label} controls lane ${j.lane?.title ?? ''}; Phosphor will not take it over.`,
    }
  return null
}

/** The user's own off on this lane wins over an agent's on. */
export function userOffRefusal(j: Judged): Refusal | null {
  if (!j.self || j.governed === 'surface') return null
  const facts = j.lane?.facts
  if (j.spec.name === 'swarm.on' && facts?.swarm?.userOff)
    return {
      code: 'user-off',
      decision: 'denied-user-off',
      text: 'The user turned Swarm off for this lane. Ask them to turn it on.',
    }
  if (j.spec.name !== 'contextFiles.set') return null
  const off = facts?.contextFiles?.userOff ?? []
  const kind = Object.keys(CONTEXT_FILE_NAMES).find((k) => j.args[k] === true && off.includes(k))
  return kind
    ? {
        code: 'user-off',
        decision: 'denied-user-off',
        text: `The user turned off ${CONTEXT_FILE_NAMES[kind]} for this lane. Ask them to turn it on.`,
      }
    : null
}

export function messageSenderRefusal(j: Judged): Refusal | null {
  return j.spec.name === 'lane.message' && !authenticatedLane(j.principal)
    ? { code: 'forbidden', text: MESSAGE_SENDER_REQUIRED }
    : null
}

export function laneMessageBusy(lane: Pick<LaneFacts, 'activity' | 'controller'>): Refusal | null {
  if (lane.activity === 'needs-input')
    return { code: 'busy', text: 'The lane needs user input. Wait for the user to answer.' }
  if (lane.controller)
    return {
      code: 'busy',
      text: 'The lane is controlled by another client. Phosphor will not take it over.',
    }
  return null
}

function busyRefusal(j: Judged): Refusal | null {
  if (j.spec.name === 'lane.message' && j.lane) return laneMessageBusy(j.lane)
  if (j.governed === 'surface' || j.scope !== 'other-lane' || j.tier === 'read') return null
  if (!j.lane?.busy || BUSY_EXEMPT.has(j.spec.name)) return null
  return {
    code: 'busy',
    text: `Lane ${j.lane.title} is running a turn; try again when it settles.`,
  }
}

function lineageOf(binding: Pick<OpsBinding, 'lanes'>, j: Judged): number | null {
  const p = j.principal
  if (p.kind === 'agent')
    return Math.max(p.lineage, binding.lanes.createdBy(p.laneRef)?.lineage ?? 0)
  if (p.kind === 'local' && p.lane !== undefined)
    return binding.lanes.createdBy(p.lane)?.lineage ?? null
  return null
}

/**
 * Every refusal that comes before the policy decision, in order. The kill
 * switch, never tier and user-off run before limits and before any
 * confirmation is looked up, so a confirmation never unlocks them.
 */
export function refuseOp(
  binding: Pick<OpsBinding, 'lanes' | 'gaps' | 'flags' | 'handlers'>,
  deps: Pick<OpsDispatcherDeps, 'surfaceAdmits'>,
  limits: OpLimits,
  j: Judged,
): Refusal | null {
  // PI_SESSION_ID can only downgrade a CLI caller; never turn it into an agent.
  if (
    j.principal.kind === 'local' &&
    j.principal.lane !== undefined &&
    j.spec.name !== 'help' &&
    j.spec.name !== 'whoami'
  ) {
    const lane = j.principal.lane
    const own =
      laneRefArg(j.spec, j.args) === undefined || j.lane?.sessionId === lane || j.lane?.ref === lane
    if (resolveSpecValue(j.spec.scope, j.args, { self: own }) === 'self')
      return { code: 'forbidden', text: 'Use the phosphor tool for this lane.' }
  }
  const gate = gateVerdict(policyCheck(j))
  if (gate?.kind === 'deny') return fromVerdict(gate)
  const unavailable = availability(binding, j.spec) ?? surfaceRefusal(j, deps)
  if (unavailable) return unavailable
  const name = j.spec.name
  const sender = messageSenderRefusal(j)
  if (sender) return sender
  if (j.self && (name === 'lane.message' || name === 'lane.wait'))
    return {
      code: 'bad-request',
      text: 'Choose another lane; this operation cannot target your own lane.',
    }
  const needsReason = j.governed === 'agent' || j.governed === 'machine'
  if (needsReason && j.tier !== 'read' && !j.request.reason?.trim())
    return { code: 'bad-request', text: reasonNeeded(j.principal) }
  const early = userOffRefusal(j) ?? busyRefusal(j)
  if (early) return early
  if (j.governed === 'surface') return null
  const limited = limits.admit({
    key: j.key,
    op: j.spec.name,
    tier: j.tier,
    lineage: lineageOf(binding, j),
    limits: effectiveLimits(j.policy),
  })
  return limited ? fromVerdict(limited) : null
}
