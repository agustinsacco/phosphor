import type { QuotaCheckpointPolicy } from './quota-checkpoint'
import { basename } from 'node:path'
import { createLaneUsage, bindLaneUsage, type UsageReaders } from './lane-usage'
import type { CreateSessionOptions, LiveSessionInfo, SessionPush } from '@shared/models'
import { RATE_LIMIT_STATUS_KEY, accountExhaustedUntil } from '@shared/claude-limits'
import type { RuntimeLog } from '../file-log'
import { forgetStagedBudget, readBudgetState, syncContextBudget } from './context-budget'
import { verifyStartupAccount } from './session-account'
import { healMissingSessionCwd } from './session-cwd'
import { bindSessionEvents, type SessionEventRuntime } from './session-events'
import type { prepareSessionLaunch } from './session-launch'
import {
  prepareSessionPolicy,
  type SessionExecution,
  type SessionPolicyRuntime,
} from './session-policy'
import type { LiveSession, SessionRegistry } from './session-registry'
import type { LaneReload } from './lane-reload'
import { applyLanePriority } from './lane-priority'
import {
  applySpawnContributions,
  attachSpawnContributions,
  type SpawnContribution,
} from './spawn-contributions'

export interface SessionStartupRuntime {
  checkpoint?: QuotaCheckpointPolicy
  usageReaders?: UsageReaders
  registry: Pick<SessionRegistry, 'create' | 'dispose'>
  /** The real folder; an owner with reserved lanes admits their folders only to their own spawns. */
  resolveWorkspace: (path: string, execution: SessionExecution) => string | null
  launch: () => ReturnType<typeof prepareSessionLaunch>
  policy: SessionPolicyRuntime
  log: RuntimeLog
  budget: Omit<SessionEventRuntime['budget'], 'paused'> & { paused: (id: string) => boolean }
  accounts: {
    remember: (sessionId: string, accountId: string) => void
    forget: (sessionId: string) => void
    hold: (accountId: string, until: number) => Promise<void>
  }
  /** `last: false` adds the folder to the recents without making it the launch folder. */
  recordWorkspace: (path: string, name: string, remember?: { last: boolean }) => void
  laneReload?: Pick<LaneReload, 'capture' | 'track'>
  /** Spawn inputs later features add; absent or empty leaves argv and env as the policy built them. */
  contributions?: readonly SpawnContribution[]
  stubContributions?: readonly SpawnContribution[]
}

export type SessionSink = (sessionId: string) => (payload: SessionPush) => void

function bindStartupEvents(
  runtime: SessionStartupRuntime,
  session: LiveSession,
  emit: (push: SessionPush) => void,
  accountId: string | undefined,
  sample?: ReturnType<typeof createLaneUsage>,
): void {
  bindSessionEvents(session, {
    emit,
    log: runtime.log,
    budget: { ...runtime.budget, paused: () => runtime.budget.paused(session.sessionId) },
    onExtensionUI: (request) => {
      if (
        accountId &&
        request.method === 'setStatus' &&
        request.statusKey === RATE_LIMIT_STATUS_KEY
      ) {
        const until = accountExhaustedUntil(request.statusText)
        if (until !== null) void runtime.accounts.hold(accountId, until).catch(() => undefined)
      }
    },
  })
  if (sample) bindLaneUsage(session, accountId, sample, emit, runtime.checkpoint)
}

function completeStartup(
  runtime: SessionStartupRuntime,
  session: LiveSession,
  options: CreateSessionOptions,
  execution: SessionExecution,
  accountId: string | undefined,
  laneConfig: string | null,
): LiveSessionInfo {
  execution.signal?.throwIfAborted()
  if (!session.client.alive) throw new Error('Session stopped during startup.')
  if (accountId) runtime.accounts.remember(session.sessionId, accountId)
  runtime.laneReload?.track(session.sessionId, laneConfig, session.client)
  // Automation must not replace the user's launch-resume folder; a lane Phosphor opens for its
  // own work (the Brain lane) only joins the recents.
  if (!execution.unattended) {
    const name = basename(options.workspacePath)
    if (execution.keepLastWorkspace)
      runtime.recordWorkspace(options.workspacePath, name, { last: false })
    else runtime.recordWorkspace(options.workspacePath, name)
  }
  return {
    sessionId: session.sessionId,
    workspacePath: session.workspacePath,
    pid: session.client.pid,
  }
}

async function spawnSession(
  runtime: SessionStartupRuntime,
  sample: ReturnType<typeof createLaneUsage> | undefined,
  rawOptions: CreateSessionOptions,
  sink: SessionSink,
  execution: SessionExecution = {},
): Promise<LiveSessionInfo> {
  execution.signal?.throwIfAborted()
  const started = performance.now()
  const options = {
    ...rawOptions,
    workspacePath:
      runtime.resolveWorkspace(rawOptions.workspacePath, execution) ?? rawOptions.workspacePath,
  }
  if (options.sessionPath) {
    const healed = await healMissingSessionCwd(options.sessionPath, options.workspacePath).catch(
      () => false,
    )
    if (healed) runtime.log('pi', 'repointed session cwd', { path: options.sessionPath })
  }
  const launch = await runtime.launch()
  const { spawnOptions, accountId, refreshDirectives, lowPriority } = await prepareSessionPolicy(
    options,
    execution,
    launch,
    runtime.policy,
  )
  const contributions = (launch.stub ? runtime.stubContributions : runtime.contributions) ?? []
  await applySpawnContributions(
    contributions,
    spawnOptions,
    execution,
    { options, ...(accountId ? { accountId } : {}) },
    runtime.log,
  )
  execution.signal?.throwIfAborted()
  // Read before the spawn: a change landing while pi starts must still count as new.
  const laneConfig =
    runtime.laneReload && !launch.stub
      ? await runtime.laneReload.capture(options.workspacePath)
      : null
  const session = runtime.registry.create(options.workspacePath, spawnOptions, execution.reserved)
  applyLanePriority(session.client.pid, lowPriority, runtime.log)
  session.refreshDirectives = refreshDirectives
  const spawned = performance.now()
  const stopOnAbort = (): void => {
    void runtime.registry.dispose(session.sessionId).catch((error: unknown) => {
      runtime.log('pi', 'startup cancellation failed', {
        sessionId: session.sessionId,
        error: String(error),
      })
    })
  }
  execution.signal?.addEventListener('abort', stopOnAbort, { once: true })
  if (execution.signal?.aborted) stopOnAbort()
  try {
    const emit = sink(session.sessionId)
    const interactive = !launch.stub && !execution.unattended && !execution.reserved
    bindStartupEvents(runtime, session, emit, accountId, interactive ? sample : undefined)
    attachSpawnContributions(contributions, session, { execution, options, log: runtime.log })
    const readyAt = launch.stub ? spawned : await prepareRpc(runtime, session, accountId, options)
    const stagedAt = performance.now()
    runtime.log('pi', 'ready', {
      sessionId: session.sessionId,
      prepareMs: Math.round(spawned - started),
      bootMs: Math.round(stagedAt - spawned),
      rpcReadyMs: Math.round(readyAt - spawned),
      budgetStageMs: Math.round(stagedAt - readyAt),
    })
    return completeStartup(runtime, session, options, execution, accountId, laneConfig)
  } catch (error) {
    await runtime.registry.dispose(session.sessionId)
    runtime.accounts.forget(session.sessionId)
    execution.signal?.throwIfAborted()
    throw error
  } finally {
    execution.signal?.removeEventListener('abort', stopOnAbort)
  }
}

async function prepareRpc(
  runtime: SessionStartupRuntime,
  session: LiveSession,
  accountId: string | undefined,
  options: Pick<CreateSessionOptions, 'claudeAccountId'>,
): Promise<number> {
  const state =
    (await verifyStartupAccount(
      session.client,
      runtime.policy.strictAccountSelection,
      accountId,
    )) ?? (await readBudgetState(session.client))
  if (options.claudeAccountId !== undefined && state.model?.provider !== 'pi-claude-cli')
    throw new Error('Pi did not select Claude for the requested account.')
  const readyAt = performance.now()
  // A fresh process always stages its budget; the memo only spares prompt preflight.
  forgetStagedBudget(session.client)
  await syncContextBudget(session.client, runtime.budget.read(), state)
  return readyAt
}

/** Low-level spawn; resumed files must be admitted through the owner's path lock. */
export function createSessionStartup(runtime: SessionStartupRuntime) {
  return spawnSession.bind(
    null,
    runtime,
    runtime.usageReaders && createLaneUsage(runtime.usageReaders),
  )
}
