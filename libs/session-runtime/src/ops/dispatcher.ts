/**
 * `createOpsDispatcher`: the owner's one entry point for agent-control ops,
 * from a lane's `phosphor` tool (`runFromTool`) and from every other principal
 * (`run`). Ops run on a per-principal queue, with a separate queue for class
 * `service` (Brain) so a search never waits behind a slow change. A tool
 * request is always answered: by its result, `timeout` at its deadline, or
 * `aborted` when the lane stops. Living contract: docs/agent-control.md.
 */
import { isOpName, type OpsRunRequest, type OpsRunResult } from '@phosphor/shared/host-protocol-ops'
import {
  LANE_WAIT_DEADLINE_MS,
  type OpReplyEnvelope,
  type OpRequestEnvelope,
} from '@phosphor/shared/ops'
import { createLaneDeferred, type LaneDeferredQueue } from './deferred'
import { createLaneWaits } from './lane-waits'
import { createOpLimits } from './limits'
import { createOpPipeline, type OpOutcome, type OpPipeline, type OpRunExtras } from './pipeline'
import { principalKey } from './principals'
import type { OpsDispatcherDeps } from './ports'
import type { OpPrincipal, OpsBinding, OpsDispatcher } from './types'

type ToolRequest =
  | { readonly request: OpsRunRequest; readonly hosts?: readonly string[] | 'all' }
  | { readonly error: string; readonly op?: string }

/** One serial chain per key; a failed task never blocks the next. */
function createOpQueues() {
  const tails = new Map<string, Promise<unknown>>()
  return {
    run<T>(key: string, task: () => Promise<T>): Promise<T> {
      const next = (tails.get(key) ?? Promise.resolve()).then(task, task)
      const tail = next.then(
        () => undefined,
        () => undefined,
      )
      tails.set(key, tail)
      void tail.then(() => {
        if (tails.get(key) === tail) tails.delete(key)
      })
      return next
    },
  }
}

function toolRequest(deps: OpsDispatcherDeps, envelope: OpRequestEnvelope): ToolRequest {
  const shared = {
    ...(envelope.confirm ? { confirm: envelope.confirm } : {}),
  }
  if (envelope.argv) {
    const parsed = deps.parseArgv(envelope.argv, envelope.content, envelope.reason)
    if (!parsed.ok)
      return {
        op: parsed.op,
        error: parsed.usage ? `${parsed.error}\n${parsed.usage}` : parsed.error,
      }
    const reason = envelope.reason ?? parsed.reason
    return {
      request: {
        op: parsed.op,
        args: parsed.args,
        ...shared,
        ...(reason !== undefined ? { reason } : {}),
        ...(parsed.page !== undefined ? { page: parsed.page } : {}),
        ...(parsed.limit !== undefined ? { limit: parsed.limit } : {}),
      },
      ...(parsed.hosts ? { hosts: parsed.hosts } : {}),
    }
  }
  if (envelope.op === undefined) return { error: 'Name an operation.' }
  return {
    request: {
      op: envelope.op,
      args: envelope.input ?? {},
      ...shared,
      ...(envelope.reason !== undefined ? { reason: envelope.reason } : {}),
    },
  }
}

function toReply(id: string, outcome: OpOutcome, now: number): OpReplyEnvelope {
  const r = outcome.result
  if (r.status === 'denied')
    return {
      v: 1,
      id,
      status: 'denied',
      code: r.code,
      text: r.text,
      ...(r.data !== undefined ? { data: r.data } : {}),
    }
  if (r.status === 'confirm')
    return {
      v: 1,
      id,
      status: 'confirm',
      confirmId: r.confirmId,
      digest: r.digest,
      title: r.title,
      message: r.message,
      timeoutMs: Math.max(1000, r.expiresAt - now),
    }
  return {
    v: 1,
    id,
    status: 'ok',
    text: r.text,
    applies: r.applies,
    ...(r.data !== undefined ? { data: r.data } : {}),
    ...(r.next !== undefined ? { next: r.next } : {}),
    ...(r.read ? { read: true as const } : {}),
    ...(outcome.effects?.length ? { effects: outcome.effects } : {}),
    ...(outcome.terminate ? { terminate: true as const } : {}),
    ...(outcome.untrusted ? { untrusted: true as const } : {}),
    ...(r.auditId !== undefined ? { auditId: r.auditId } : {}),
  }
}

const failed = (code: 'timeout' | 'aborted', id: string, text: string): OpReplyEnvelope => ({
  v: 1,
  id,
  status: 'error',
  code,
  text,
})

/** The dispatcher's state, shared by its module-level steps. */
interface DispatcherCore {
  readonly deps: OpsDispatcherDeps
  readonly now: () => number
  readonly pipeline: OpPipeline
  readonly queues: ReturnType<typeof createOpQueues>
  readonly waits: ReturnType<typeof createLaneWaits>
  readonly deferred: LaneDeferredQueue
  /** Tool and run requests of a lane here, so `cancelLane` can abort them. */
  readonly inflight: Map<string, Set<AbortController>>
}

const STOPPED = 'Phosphor stopped this operation.'

function track(
  core: DispatcherCore,
  principal: OpPrincipal,
): { controller: AbortController; release: () => void } {
  const controller = new AbortController()
  if (principal.kind !== 'agent') return { controller, release: () => undefined }
  const { inflight } = core
  const set = inflight.get(principal.sessionId) ?? new Set<AbortController>()
  set.add(controller)
  inflight.set(principal.sessionId, set)
  return {
    controller,
    release: () => {
      set.delete(controller)
      if (set.size === 0 && inflight.get(principal.sessionId) === set)
        inflight.delete(principal.sessionId)
    },
  }
}

const SAFE_WORD = /^[A-Za-z][\w-]{0,63}$/

/** A V8 frame as `function file:line`, basename only: no path or message reaches the log. */
function safeFrame(line: string): string | null {
  const m = /^at (?:(.+?) \()?(.+):(\d+):\d+\)?$/.exec(line.trim())
  if (!m) return null
  const name = (m[1] ?? '').replace(/[^\w.$<>]/g, '').slice(0, 80)
  const file = (m[2]!.split(/[\\/]/).pop() ?? '').replace(/[^\w .@+-]/g, '').slice(0, 80)
  return [name, `${file}:${m[3]}`].filter(Boolean).join(' ')
}

/** A thrown value's safe cause for the service log: its class, a known code and sanitized frames. */
function thrown(error: unknown): { error: string; code?: string; frames?: string[] } {
  if (!(error instanceof Error)) return { error: typeof error }
  const code = (error as { code?: unknown }).code
  // V8 prints `name: message` first, and a message can span lines that look like frames.
  const head = String(error)
  const stack = error.stack ?? ''
  const frames = (stack.startsWith(head) ? stack.slice(head.length) : '')
    .split('\n')
    .flatMap((line) => safeFrame(line) ?? [])
    .slice(0, 5)
  return {
    error: SAFE_WORD.test(error.name) ? error.name : 'Error',
    ...(typeof code === 'string' && SAFE_WORD.test(code) ? { code } : {}),
    ...(frames.length ? { frames } : {}),
  }
}

/** Queued per principal and class; a request aborted while queued never runs. */
function execute(
  core: DispatcherCore,
  principal: OpPrincipal,
  request: OpsRunRequest,
  signal: AbortSignal,
  deadlineAt: number,
  extras: Omit<OpRunExtras, 'signal' | 'deadlineAt' | 'now'> = {},
  onStart?: () => void,
): Promise<OpOutcome | null> {
  // Undo awaits its inverse, which runs on this same principal’s ordinary control queue.
  const group =
    request.op === 'audit.undo' ? request.op : (core.pipeline.spec(request.op)?.class ?? 'control')
  const key = `${principalKey(principal)}|${group}`
  const task = async (): Promise<OpOutcome | null> => {
    if (signal.aborted) return null
    onStart?.()
    try {
      return await core.pipeline.execute(principal, request, {
        ...extras,
        signal,
        deadlineAt,
        now: core.now,
      })
    } catch (error) {
      core.deps.log('ops', 'op failed', { op: request.op, phase: 'dispatch', ...thrown(error) })
      return {
        result: {
          status: 'denied',
          code: 'unavailable',
          text: `${request.op} failed during dispatch. Retry or check the Phosphor service logs.`,
        },
      }
    }
  }
  if (request.op !== 'lane.wait') return core.queues.run(key, task)
  if (signal.aborted) return Promise.resolve(null)
  const slot = core.waits.take(principal, signal)
  return typeof slot === 'function' ? task().finally(slot) : Promise.resolve({ result: slot })
}

async function runOp(
  core: DispatcherCore,
  principal: OpPrincipal,
  request: OpsRunRequest,
  hosts: OpRunExtras['hosts'],
  deadlineMs: number,
  caller?: AbortSignal,
): Promise<OpsRunResult> {
  const { controller, release } = track(core, principal)
  const deadlineAt = core.now() + deadlineMs
  const timer = setTimeout(() => controller.abort(), deadlineMs)
  try {
    const signal = caller ? AbortSignal.any([caller, controller.signal]) : controller.signal
    const outcome = await execute(core, principal, request, signal, deadlineAt, {
      hosts,
    })
    return outcome?.result ?? { status: 'denied', code: 'unavailable', text: STOPPED }
  } finally {
    clearTimeout(timer)
    release()
  }
}

/** Callers give at most a backstop; only the owner knows the resolved command. */
function catalogDeadline(core: DispatcherCore, request: OpsRunRequest, backstop: number): number {
  const spec = core.pipeline.spec(request.op)
  const tier = spec?.tier
  // Target resolution runs after queue admission. Use the shorter budget only
  // when this invocation is a read regardless of the target.
  const read =
    typeof tier === 'function'
      ? tier(request.args, { self: true }) === 'read' &&
        tier(request.args, { self: false }) === 'read'
      : tier === 'read'
  return Math.min(backstop, spec?.deadlineMs ?? (read ? 30_000 : 60_000))
}

/** Always answers: the op's reply, `timeout` at the tool's deadline, or `aborted` on Stop. */
async function runFromTool(
  core: DispatcherCore,
  sessionId: string,
  envelope: OpRequestEnvelope,
): Promise<OpReplyEnvelope> {
  const id = envelope.id
  const principal = core.deps.agentFor(sessionId)
  if (!principal)
    return {
      v: 1,
      id,
      status: 'denied',
      code: 'unavailable',
      text: 'This lane is not known to Phosphor.',
    }
  const parsed = toolRequest(core.deps, envelope)
  if ('error' in parsed)
    return { v: 1, id, op: parsed.op, status: 'denied', code: 'bad-request', text: parsed.error }
  const { op } = parsed.request
  const deadline = catalogDeadline(core, parsed.request, envelope.deadlineMs)
  let phase = 'queue'
  const { controller, release } = track(core, principal)
  const deadlineAt = core.now() + deadline
  let settle: (reply: OpReplyEnvelope) => void = () => undefined
  const early = new Promise<OpReplyEnvelope>((resolve) => (settle = resolve))
  let writeDispatched = false
  const timer = setTimeout(() => {
    core.deps.log('ops', 'op timed out', { op, phase, deadlineMs: deadline })
    const advice = writeDispatched
      ? 'A remote change may be unconfirmed; check its host before retrying.'
      : phase === 'queue'
        ? 'Wait for the earlier operation to finish, then retry.'
        : 'Check the result before retrying a change.'
    settle(
      failed(
        'timeout',
        id,
        `Phosphor timed out during ${phase} after ${deadline / 1000} seconds. ${advice}`,
      ),
    )
    controller.abort()
  }, deadline)
  controller.signal.addEventListener('abort', () => settle(failed('aborted', id, STOPPED)), {
    once: true,
  })
  const extras = {
    onRemoteWrite: () => {
      writeDispatched = true
    },
    ...(envelope.facts ? { facts: envelope.facts } : {}),
    ...(parsed.hosts ? { hosts: parsed.hosts } : {}),
  }
  const work = execute(
    core,
    principal,
    parsed.request,
    controller.signal,
    deadlineAt,
    extras,
    () => {
      phase = 'execution'
    },
  ).then((outcome) => (outcome ? toReply(id, outcome, core.now()) : failed('aborted', id, STOPPED)))
  try {
    const reply = await Promise.race([work, early])
    return isOpName(op) ? { ...reply, op } : reply
  } finally {
    clearTimeout(timer)
    release()
  }
}

export function createOpsDispatcher(binding: OpsBinding, deps: OpsDispatcherDeps): OpsDispatcher {
  const now = deps.now ?? Date.now
  const deferred = createLaneDeferred(binding, deps.log)
  const pipeline = createOpPipeline(binding, deps, { limits: createOpLimits(now), deferred, now })
  const core: DispatcherCore = {
    deps,
    now,
    pipeline,
    queues: createOpQueues(),
    waits: createLaneWaits(),
    deferred,
    inflight: new Map(),
  }
  const run = (principal: OpPrincipal, request: OpsRunRequest, signal?: AbortSignal) =>
    runOp(
      core,
      principal,
      request,
      undefined,
      catalogDeadline(core, request, LANE_WAIT_DEADLINE_MS),
      request.op === 'lane.wait' ? signal : undefined,
    )
  return {
    run,
    async runFromCli(principal, envelope, signal) {
      const parsed = toolRequest(deps, envelope)
      if ('error' in parsed) return { status: 'denied', code: 'bad-request', text: parsed.error }
      return runOp(
        core,
        principal,
        parsed.request,
        parsed.hosts,
        catalogDeadline(core, parsed.request, envelope.deadlineMs),
        parsed.request.op === 'lane.wait' ? signal : undefined,
      )
    },
    runFromTool: (sessionId, envelope) => runFromTool(core, sessionId, envelope),
    surfaceAnswered: (sessionId, response, origin) =>
      deps.confirms.surfaceAnswered(sessionId, response, origin),
    confirmSeen: (sessionId, dialog) => deps.confirms.confirmSeen(sessionId, dialog),
    settled: (sessionId) => deferred.settled(sessionId),
    userPrompted: (sessionId) => deferred.userPrompted(sessionId),
    cancelLane(sessionId) {
      for (const controller of core.inflight.get(sessionId) ?? []) controller.abort()
      core.inflight.delete(sessionId)
      deferred.cancel(sessionId)
      deps.confirms.voidSession(sessionId)
    },
    async undo(principal, auditId) {
      if (principal.kind !== 'surface')
        return {
          status: 'denied',
          code: 'forbidden',
          text: 'Only the user can undo an agent change.',
        }
      return deps.undo.run(principal, auditId, run)
    },
  }
}
