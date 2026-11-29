import { registry } from '../registry'
import { access } from 'node:fs/promises'
import { decideSession, recordWorkspaceIntent, withWorkspace } from '../maintenance/history'
import { createSessionStartup } from '@phosphor/session-runtime/pi/session-startup'
import { createSessionService } from '@phosphor/session-runtime/pi/session-service'
import { sessionPaths } from './session-path-lock'
import { createOpsContribution } from './contributions/ops'
import { createBrainContribution } from './contributions/brain'
import { piStubPath, stubBrainEnabled, stubOpsEnabled } from './stub'
import type { SessionExecution } from '@phosphor/session-runtime/pi/session-policy'
import { desktopSessionSink } from './session-events'
import { prepareDesktopSessionLaunch } from './session-launch'
import { desktopSessionPolicy } from './session-policy'
import { accountUsageEnv, holdAccount } from '../claude/accounts'
import { fetchUsageSnapshot } from '../claude/usage'
import { fetchCodexUsage } from './codex-usage'
import { getClaudeAccountPrefs } from '../store'
import { claudeBinOverride } from './stub'
import { forgetSpawnAccount, rememberSpawnAccount } from './session-accounts'
import { watchContextBudget, withBudgetCompaction } from './context-budget'
import {
  isRoutineSession,
  routineSessionForPath,
  observeRoutineSession,
} from '@phosphor/session-runtime/routines/ownership'
import { getPrefs, recordWorkspace, realPathOrNull } from '../store'
import type { CreateSessionOptions, LiveSessionInfo } from '@shared/models'
import { log } from '../debug-log'
import { localRuntimeMode } from '../local-machine/mode'
import { createLaneReload } from '@phosphor/session-runtime/pi/lane-reload'
import { createLaneConfigFingerprint } from '@phosphor/session-runtime/pi/lane-config'
import { mcpConfigPaths, mcpDirs } from '@phosphor/session-runtime/pi/mcp-config'
import { desktopSpawnContributions } from './contributions'

/** MCP and package config changes reach running lanes before their next turn. */
const laneReload = createLaneReload({
  fingerprint: createLaneConfigFingerprint(mcpDirs, mcpConfigPaths),
  log,
  // A reload can change the lane's commands (MCP prompts are commands).
  onApplied: () => {
    void import('./catalogue').then((m) => m.invalidatePiCommands())
  },
})

const spawn = createSessionStartup({
  registry,
  resolveWorkspace: realPathOrNull,
  launch: prepareDesktopSessionLaunch,
  policy: desktopSessionPolicy,
  usageReaders: {
    codex: fetchCodexUsage,
    claude: async (id) => {
      const account = getClaudeAccountPrefs().accounts.find((a) => a.id === id)
      if (!account) return { ok: false }
      return fetchUsageSnapshot({
        cacheKey: id,
        extraEnv: accountUsageEnv(account),
        claudeOverride: claudeBinOverride(),
      })
    },
  },
  log,
  budget: {
    watch: watchContextBudget,
    read: () => getPrefs().contextBudget,
    paused: isRoutineSession,
  },
  accounts: { remember: rememberSpawnAccount, forget: forgetSpawnAccount, hold: holdAccount },
  // In daemon mode the service owns This Mac's recents; the one in-app lane, Desktop's private
  // Brain lane, must leave Desktop's legacy prefs untouched (the migration tripwire reads them).
  recordWorkspace: (...args) => {
    if (localRuntimeMode() !== 'daemon') recordWorkspace(...args)
  },
  laneReload,
  contributions: desktopSpawnContributions(),
  stubContributions: [
    ...(stubOpsEnabled() ? [createOpsContribution()] : []),
    ...(stubBrainEnabled() ? [createBrainContribution()] : []),
  ],
})

const service = createSessionService<Electron.WebContents>({
  registry,
  paths: sessionPaths,
  spawn: (options, target, execution = {}) =>
    spawn(
      options,
      (id) => desktopSessionSink(id, target, () => execution.unattended ?? false),
      execution,
    ),
  isStub: () => Boolean(piStubPath()),
  packages: desktopSessionPolicy.packages,
  readBudget: () => getPrefs().contextBudget,
  withBudgetCompaction,
  forgetAccount: forgetSpawnAccount,
  laneReload,
  routines: {
    owns: isRoutineSession,
    sessionForPath: routineSessionForPath,
    observe: observeRoutineSession,
    cancel: async (id) => {
      const { cancelRoutineSession } = await import('../routines')
      await cancelRoutineSession(id)
    },
  },
})

export const desktopSessions = {
  ...service,
  create: (
    options: CreateSessionOptions,
    target?: Electron.WebContents,
    execution: SessionExecution = {},
  ) => {
    // Record intent before queueing behind a sweep. A resumed conversation is unfinished.
    recordWorkspaceIntent(options.workspacePath)
    if (options.sessionPath && localRuntimeMode() !== 'daemon')
      decideSession(options.sessionPath, false)
    return withWorkspace(options.workspacePath, async () => {
      await access(options.workspacePath)
      return service.create(options, target, execution)
    })
  },
}

/** Both IPC and routines enter the same process-local admission boundary. */
export function spawnSession(
  options: CreateSessionOptions,
  target?: Electron.WebContents,
  execution: SessionExecution = {},
): Promise<LiveSessionInfo> {
  return desktopSessions.create(options, target, execution)
}
