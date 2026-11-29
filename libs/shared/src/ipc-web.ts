import { ARCHIVE_WEB } from './ipc-web-archive'
import type { IpcInvokeChannel } from './ipc'
import { BRAIN_WEB, LOCAL_MACHINE_WEB, connectorConfig } from './ipc-web-exclusions'

export type WebIpcClassification =
  { kind: 'remote-supported' } | { kind: 'browser-local' } | { kind: 'unsupported'; reason: string }

const remote = { kind: 'remote-supported' } as const
const browser = { kind: 'browser-local' } as const
const unsupported = (reason: string) => ({ kind: 'unsupported', reason }) as const

const localPi = unsupported(
  'Local pi processes and machine configuration are unavailable in the browser.',
)
const native = unsupported('This native or mutating Host feature is unavailable in the browser.')
const localRoutines = unsupported(
  'Local routine execution and native background services require Desktop.',
)
const hostFilesOnly = unsupported('Browser file access goes through Host reads and writes only.')

/** Every new IPC channel requires an explicit browser admission decision. */
export const IPC_WEB = {
  ...BRAIN_WEB,
  ...LOCAL_MACHINE_WEB,
  'ops:run': remote,
  'hosts:tailscaleStatus': native,
  'hosts:models': remote,
  'hosts:commands': remote,
  'hosts:claude': remote,
  'hosts:claudeUsage': remote,
  'hosts:providers': remote,
  'hosts:telemetry': remote,
  'hosts:repositoryFiles': remote,
  'hosts:repositoryFile': remote,
  'hosts:skills': remote,
  'hosts:skillExport': remote,
  'hosts:skillInstall': remote,
  // Host to Host only, relayed through the page's memory; This Mac is never an end.
  'hosts:laneMovePlan': remote,
  'hosts:laneMove': remote,
  'hosts:providerLogin': remote,
  'hosts:settingsAccess': remote,
  'hosts:settingsRead': remote,
  'hosts:settingsPatch': remote,
  'hosts:settingsCheck': remote,
  'hosts:machineTask': remote,
  'hosts:machineShell': remote,
  'hosts:claudeAccount': remote,
  'hosts:uploadAttachments': remote,
  'hosts:snapshot': remote,
  'hosts:reconnect': remote,
  'hosts:traffic': native,
  'hosts:setFocusedLane': remote,
  'hosts:openLane': remote,
  'hosts:createLane': remote,
  'hosts:stopLane': remote,
  'hosts:resumeLane': remote,
  'hosts:takeControl': remote,
  'hosts:markRead': remote,
  'hosts:exportLaneHtml': remote,
  // A Host file read whole into this tab (BROWSER_FILE_BYTES), saved as a browser download or
  // shown from a Blob URL; cancelling only stops this tab's reads.
  'hosts:fileDownload': remote,
  'hosts:fileDownloadCancel': browser,
  'hosts:filePreviewUrl': remote,
  'hosts:subagentHistory': remote,
  'hosts:subagentInspect': remote,
  ...ARCHIVE_WEB,
  'hosts:deleteLane': remote,
  'hosts:listFolders': remote,
  'hosts:addRepository': remote,
  'hosts:createFolder': remote,
  'hosts:removeRepository': remote,
  'hosts:orderRepositories': remote,
  'hosts:setLaneMarks': remote,
  'hosts:releaseControl': remote,
  'routines:list': remote,
  'routines:save': remote,
  'routines:check': localRoutines,
  'routines:history': remote,
  'routines:laneIndex': localRoutines,
  'routines:promoteRun': localRoutines,
  'routines:run': remote,
  'routines:cancel': remote,
  'routines:skipNext': remote,
  'routines:archive': remote,
  'routines:delete': remote,
  'routines:pauseAll': remote,
  'routines:background': localRoutines,
  'pi:health': localPi,
  'pi:createSession': localPi,
  'pi:command': remote,
  'pi:extensionUiResponse': remote,
  'pi:disposeSession': remote,
  'pi:listLiveSessions': remote,
  'pi:generateTitle': localPi,
  'app:getPrefs': browser,
  'app:setTheme': browser,
  'app:selectFolder': unsupported(
    'Native settings, local paths and persistent session data are unavailable in the browser.',
  ),
  'app:createSandbox': unsupported(
    'Native settings, local paths and persistent session data are unavailable in the browser.',
  ),
  'app:listSandboxes': unsupported(
    'Native settings, local paths and persistent session data are unavailable in the browser.',
  ),
  'app:renameSandbox': unsupported(
    'Native settings, local paths and persistent session data are unavailable in the browser.',
  ),
  'app:deleteSandbox': unsupported(
    'Native settings, local paths and persistent session data are unavailable in the browser.',
  ),
  'artifacts:stageHtml': browser,
  'artifacts:exportPdf': unsupported(
    'Artifact deletion and native PDF export are unavailable in the browser.',
  ),
  'artifacts:forSession': remote,
  'artifacts:list': remote,
  'artifacts:read': remote,
  'artifacts:remove': unsupported(
    'Artifact deletion and native PDF export are unavailable in the browser.',
  ),
  'app:setPinnedSessions': unsupported(
    'Native settings, local paths and persistent session data are unavailable in the browser.',
  ),
  'app:setRewoundSessions': unsupported(
    'Native settings, local paths and persistent session data are unavailable in the browser.',
  ),
  'app:setSessionOrder': browser,
  'app:setLaneMarkers': unsupported(
    'Native settings, local paths and persistent session data are unavailable in the browser.',
  ),
  'app:setLanePrefs': browser,
  'app:setModelPicks': browser,
  'app:setLastSession': unsupported(
    'Native settings, local paths and persistent session data are unavailable in the browser.',
  ),
  'app:resumeTarget': browser,
  'app:setFontPrefs': browser,
  'app:setWorktreePrefs': browser,
  'app:setAgentDirectives': unsupported(
    'Native settings, local paths and persistent session data are unavailable in the browser.',
  ),
  'app:clearRetiredDirectives': unsupported(
    'Native settings, local paths and persistent session data are unavailable in the browser.',
  ),
  'app:setContextBudget': unsupported(
    'Native settings, local paths and persistent session data are unavailable in the browser.',
  ),
  'app:setContextFile': unsupported(
    'Native settings, local paths and persistent session data are unavailable in the browser.',
  ),
  'app:setRecentWorkspaces': unsupported(
    'Native settings, local paths and persistent session data are unavailable in the browser.',
  ),
  'app:debugLogPath': unsupported(
    'Native settings, local paths and persistent session data are unavailable in the browser.',
  ),
  'app:revealDebugLog': unsupported(
    'Native settings, local paths and persistent session data are unavailable in the browser.',
  ),
  'app:setCollapsedWorkspaces': browser,
  'app:recordWorkspace': unsupported(
    'Native settings, local paths and persistent session data are unavailable in the browser.',
  ),
  'app:markSessionSeen': unsupported(
    'Native settings, local paths and persistent session data are unavailable in the browser.',
  ),
  'app:setDraft': browser,
  'app:clearDraft': browser,
  'app:writeDraftBlob': browser,
  'app:readDraftBlob': browser,
  'app:deleteDraftBlob': browser,
  'app:sweepDrafts': browser,
  'app:recoveredDrafts': unsupported('Recovered drafts are kept in Desktop’s own preferences.'),
  'app:recoveredDraftAction': unsupported(
    'Recovered drafts are kept in Desktop’s own preferences.',
  ),
  'app:userInfo': unsupported(
    'Native settings, local paths and persistent session data are unavailable in the browser.',
  ),
  'app:about': unsupported(
    'Native settings, local paths and persistent session data are unavailable in the browser.',
  ),
  'app:saveDialog': unsupported(
    'Native settings, local paths and persistent session data are unavailable in the browser.',
  ),
  'app:revealPath': unsupported(
    'Native settings, local paths and persistent session data are unavailable in the browser.',
  ),
  'app:openExternal': browser,
  'app:notify': browser,
  'clipboard:writeImage': browser,
  'clipboard:readImage': browser,
  'clipboard:writeFiles': unsupported(
    'Native file clipboard integration is unavailable in the browser.',
  ),
  'clipboard:readFiles': unsupported(
    'Native file clipboard integration is unavailable in the browser.',
  ),
  'writing:setPrefs': unsupported(
    'Native writing integration and prompt learning are unavailable in the browser.',
  ),
  'writing:edit': unsupported(
    'Native writing integration and prompt learning are unavailable in the browser.',
  ),
  'writing:learnWord': unsupported(
    'Native writing integration and prompt learning are unavailable in the browser.',
  ),
  'writing:prompts': unsupported(
    'Native writing integration and prompt learning are unavailable in the browser.',
  ),
  'writing:recordPrompt': unsupported(
    'Native writing integration and prompt learning are unavailable in the browser.',
  ),
  'writing:clearPrompts': unsupported(
    'Native writing integration and prompt learning are unavailable in the browser.',
  ),
  'fs:listFiles': remote,
  'pi:agentSettings': localPi,
  'pi:agentSettingsScoped': localPi,
  'pi:commands': localPi,
  'pi:catalogueModels': localPi,
  'pi:readConfigFile': localPi,
  'pi:writeConfigFile': localPi,
  // A Host's file is edited through hosts:settingsRead / hosts:settingsPatch.
  'pi:readInstructions': localPi,
  'pi:writeInstructions': localPi,
  'pi:webSearchConfig': localPi,
  'pi:patchWebSearchConfig': localPi,
  'pi:patchAgentSettings': localPi,
  'pi:checkAgentSettings': localPi,
  'pi:listResources': localPi,
  'pi:subscriptionAuth': localPi,
  'pi:codexUsage': localPi,
  'pi:loginTerminal': localPi,
  'pi:startLogin': localPi,
  'pi:cancelLogin': localPi,
  'pi:logout': localPi,
  'skills:list': remote,
  'skills:restoreBundled': unsupported('This native service requires Desktop.'),
  'skills:readFile': remote,
  'skills:create': unsupported('This native service requires Desktop.'),
  'skills:writeFile': unsupported('This native service requires Desktop.'),
  'skills:delete': unsupported('This native service requires Desktop.'),
  'skills:export': unsupported('This native service requires Desktop.'),
  'skills:saveBundle': browser,
  'skills:install': unsupported('This native service requires Desktop.'),
  'skills:importPick': unsupported('This native service requires Desktop.'),
  'skills:importConfirm': unsupported('This native service requires Desktop.'),
  'packages:list': unsupported(
    'Provider installation and native package management require Desktop.',
  ),
  'packages:run': unsupported(
    'Provider installation and native package management require Desktop.',
  ),
  'packages:installPi': unsupported(
    'Provider installation and native package management require Desktop.',
  ),
  'packages:detect': unsupported(
    'Provider installation and native package management require Desktop.',
  ),
  'packages:checkUpdates': unsupported(
    'Provider installation and native package management require Desktop.',
  ),
  'packages:claudeStatus': unsupported(
    'Provider installation and native package management require Desktop.',
  ),
  'packages:claudeCliLatest': unsupported(
    'Provider installation and native package management require Desktop.',
  ),
  'packages:updateClaudeCli': unsupported(
    'Provider installation and native package management require Desktop.',
  ),
  'claude:startLogin': unsupported(
    'Native provider credentials and processes are not browser-accessible.',
  ),
  'claude:submitCode': unsupported(
    'Native provider credentials and processes are not browser-accessible.',
  ),
  'claude:cancelLogin': unsupported(
    'Native provider credentials and processes are not browser-accessible.',
  ),
  'claude:logout': unsupported(
    'Native provider credentials and processes are not browser-accessible.',
  ),
  'control:machines': remote,
  'control:lookupEnrollment': remote,
  'control:approveEnrollment': remote,
  'control:renameMachine': remote,
  'control:removeMachine': remote,
  'control:setMachineReach': remote,
  'account:get': remote,
  'account:signIn': remote,
  'account:cancelSignIn': unsupported('This native service requires Desktop.'),
  'account:signOut': remote,
  'claude:accounts': unsupported(
    'Native provider credentials and processes are not browser-accessible.',
  ),
  'claude:removeAccount': unsupported(
    'Native provider credentials and processes are not browser-accessible.',
  ),
  'claude:reorderAccounts': unsupported(
    'Native provider credentials and processes are not browser-accessible.',
  ),
  'claude:setRouting': unsupported(
    'Native provider credentials and processes are not browser-accessible.',
  ),
  'claude:refreshAccountUsage': unsupported(
    'Native provider credentials and processes are not browser-accessible.',
  ),
  'claude:bindSession': unsupported(
    'Native provider credentials and processes are not browser-accessible.',
  ),
  'claude:assignSession': unsupported(
    'Native provider credentials and processes are not browser-accessible.',
  ),
  'claude:accountSessions': unsupported(
    'Native provider credentials and processes are not browser-accessible.',
  ),
  'claude:sessionAccount': unsupported(
    'Native provider credentials and processes are not browser-accessible.',
  ),
  'claude:usageSnapshot': unsupported(
    'Native provider credentials and processes are not browser-accessible.',
  ),
  'packages:testClaudeProvider': unsupported(
    'Provider installation and native package management require Desktop.',
  ),
  'mcp:readConfigs': connectorConfig,
  'mcp:upsertServer': connectorConfig,
  'mcp:removeServer': connectorConfig,
  'mcp:setEnabled': connectorConfig,
  'mcp:list': connectorConfig,
  'mcp:readChecks': unsupported('Use the selected machine’s connector settings.'),
  'mcp:checkServer': unsupported('Use the selected machine’s connector settings.'),
  'mcp:cancelCheck': unsupported('Use the selected machine’s connector settings.'),
  'mcp:laneControl': unsupported('Use the selected machine’s connector settings.'),
  'mcp:setExposure': unsupported('Use the selected machine’s connector settings.'),
  'mcp:authorize': connectorConfig,
  'mcp:cancelAuth': connectorConfig,
  'mcp:logout': connectorConfig,
  'mcp:migrationPlan': connectorConfig,
  'mcp:migrate': connectorConfig,
  'mcp:readFile': connectorConfig,
  'mcp:writeFile': connectorConfig,
  'sessions:list': unsupported('Local session files and mutations require Desktop.'),
  'sessions:setCompleted': unsupported('Local session maintenance requires Desktop.'),
  'sessions:retainedWorkspaces': unsupported('Local session maintenance requires Desktop.'),
  'sessions:restoreWorktree': unsupported('Local session maintenance requires Desktop.'),
  'sessions:worktreeRecovery': unsupported('Local session maintenance requires Desktop.'),
  'sessions:recreateWorktree': unsupported('Local session maintenance requires Desktop.'),
  'sessions:stats': unsupported('Local session files and mutations require Desktop.'),
  'sessions:watch': unsupported('Local session files and mutations require Desktop.'),
  'sessions:unwatch': unsupported('Local session files and mutations require Desktop.'),
  'sessions:delete': unsupported('Local session files and mutations require Desktop.'),
  'sessions:readTree': unsupported('Local session files and mutations require Desktop.'),
  'sessions:readTranscript': unsupported('Local session files require Desktop.'),
  'sessions:appendLabel': unsupported('Local session files and mutations require Desktop.'),
  'sessions:jump': unsupported('Local session files and mutations require Desktop.'),
  'sessions:forkAt': unsupported('Local session files and mutations require Desktop.'),
  'sessions:claudeSessionId': unsupported('Local session files and mutations require Desktop.'),
  'sessions:forkClaudeLedger': unsupported('Local session files and mutations require Desktop.'),
  'gh:prForBranch': unsupported('This native service requires Desktop.'),
  'gh:prsForRepo': remote,
  'gh:prSummaries': remote,
  'gh:prDetail': remote,
  'gh:available': unsupported('This native service requires Desktop.'),
  'git:info': unsupported('Only Host-scoped read-only status and file comparisons are available.'),
  'git:infoBatch': unsupported(
    'Only Host-scoped read-only status and file comparisons are available.',
  ),
  'git:statusMap': remote,
  'git:sessionBaseline': unsupported(
    'Only Host-scoped read-only status and file comparisons are available.',
  ),
  'git:showFileAt': remote,
  'git:restoreFileTo': unsupported(
    'Only Host-scoped read-only status and file comparisons are available.',
  ),
  'git:listWorktrees': unsupported(
    'Only Host-scoped read-only status and file comparisons are available.',
  ),
  'git:listBranches': unsupported(
    'Only Host-scoped read-only status and file comparisons are available.',
  ),
  'git:startPoint': unsupported(
    'Only Host-scoped read-only status and file comparisons are available.',
  ),
  'git:addWorktree': unsupported(
    'Only Host-scoped read-only status and file comparisons are available.',
  ),
  'git:createLaneWorktree': unsupported(
    'Only Host-scoped read-only status and file comparisons are available.',
  ),
  'git:removeWorktree': unsupported(
    'Only Host-scoped read-only status and file comparisons are available.',
  ),
  'git:renameBranch': unsupported(
    'Only Host-scoped read-only status and file comparisons are available.',
  ),
  'git:pruneWorktrees': unsupported(
    'Only Host-scoped read-only status and file comparisons are available.',
  ),
  'maintenance:scan': unsupported('This native service requires Desktop.'),
  'maintenance:run': unsupported('This native service requires Desktop.'),
  'maintenance:setPrefs': unsupported('This native service requires Desktop.'),
  'headroom:status': unsupported('This native service requires Desktop.'),
  'headroom:setEnabled': unsupported('This native service requires Desktop.'),
  'headroom:start': unsupported('This native service requires Desktop.'),
  'headroom:stop': unsupported('This native service requires Desktop.'),
  'headroom:install': unsupported('This native service requires Desktop.'),
  'optimization:stats': unsupported('This native service requires Desktop.'),
  'voice:status': unsupported('This native service requires Desktop.'),
  'voice:setPrefs': unsupported('This native service requires Desktop.'),
  'voice:start': unsupported('This native service requires Desktop.'),
  'voice:audio': unsupported('This native service requires Desktop.'),
  'voice:stop': unsupported('This native service requires Desktop.'),
  'voice:cancel': unsupported('This native service requires Desktop.'),
  'git:commitAll': unsupported(
    'Only Host-scoped read-only status and file comparisons are available.',
  ),
  'git:mergeBranch': unsupported(
    'Only Host-scoped read-only status and file comparisons are available.',
  ),
  'git:fetch': unsupported('Only Host-scoped read-only status and file comparisons are available.'),
  'git:pull': unsupported('Only Host-scoped read-only status and file comparisons are available.'),
  'git:updateFromMain': unsupported(
    'Only Host-scoped read-only status and file comparisons are available.',
  ),
  'git:checkoutBranch': unsupported(
    'Only Host-scoped read-only status and file comparisons are available.',
  ),
  'fs:readDir': hostFilesOnly,
  'fs:readFile': remote,
  'fs:previewUrl': hostFilesOnly,
  'fs:openInDefaultApp': hostFilesOnly,
  'fs:quickLook': hostFilesOnly,
  'fs:writeFile': remote,
  'fs:createFile': remote,
  'fs:createDir': remote,
  'fs:rename': remote,
  'fs:trash': remote,
  'fs:transfer': remote,
  'fs:pickEntries': hostFilesOnly,
  'fs:watchWorkspace': hostFilesOnly,
  'fs:statDirs': hostFilesOnly,
  'fs:searchWorkspace': hostFilesOnly,
  'fs:cancelWorkspaceSearch': hostFilesOnly,
  'pty:create': remote,
  'pty:attach': remote,
  'pty:write': remote,
  'pty:resize': remote,
  'pty:kill': remote,
  'updates:state': unsupported('Native updates require Desktop.'),
  'updates:check': unsupported('Native updates require Desktop.'),
  'updates:restartAndInstall': unsupported('Native updates require Desktop.'),
  'feedback:state': unsupported('This native service requires Desktop.'),
  'feedback:submit': unsupported('This native service requires Desktop.'),
  'feedback:dismiss': unsupported('This native service requires Desktop.'),
} satisfies Record<IpcInvokeChannel, WebIpcClassification>

export type WebSupportedChannel = {
  [C in IpcInvokeChannel]: (typeof IPC_WEB)[C]['kind'] extends 'unsupported' ? never : C
}[IpcInvokeChannel]
