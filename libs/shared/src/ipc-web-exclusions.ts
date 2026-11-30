export const connectorConfig = {
  kind: 'unsupported',
  reason: 'Connector configuration and credentials belong to the Host or Desktop.',
} as const

const localBrain = {
  kind: 'unsupported',
  reason: 'Brain is a local Desktop prototype; remote access is unavailable.',
} as const

/** Brain reads one machine's local database and runs its own lanes' models: Desktop only. */
export const BRAIN_WEB = {
  'brain:tidyChanges': localBrain,
  'brain:tidyUndo': localBrain,
  'brain:defrag': localBrain,
  'brain:defragStop': localBrain,
  'brain:undoRun': localBrain,
  'brain:status': localBrain,
  'brain:reread': localBrain,
  'brain:neverRead': localBrain,
  'brain:setPrefs': localBrain,
  'brain:download': localBrain,
  'brain:removeModel': localBrain,
  'brain:queue': localBrain,
  'brain:cancel': localBrain,
  'brain:extraction': localBrain,
  'brain:retry': localBrain,
  'brain:reset': localBrain,
  'brain:merge': localBrain,
  'brain:describe': localBrain,
  'brain:removeName': localBrain,
  'brain:split': localBrain,
  'brain:find': localBrain,
  'brain:overview': localBrain,
  'brain:neighbourhood': localBrain,
  'brain:entity': localBrain,
  'brain:entityMemories': localBrain,
  'brain:path': localBrain,
  'brain:memory': localBrain,
  'brain:forget': localBrain,
  'brain:ask': localBrain,
  'brain:tell': localBrain,
  'brain:laneRead': localBrain,
  'brain:setOwner': localBrain,
}

const hostBrainPort = {
  kind: 'unsupported',
  reason: 'This native or mutating Host feature is unavailable in the browser.',
} as const

/** The browser binds the typed hostBrain port directly, not the Desktop IPC transport. */
export const HOST_BRAIN_WEB = {
  'hosts:brain': hostBrainPort,
  'hosts:brainAccess': hostBrainPort,
  'hosts:brainApprovals': hostBrainPort,
  'hosts:brainAnswer': hostBrainPort,
}

const localRuntime = {
  kind: 'unsupported',
  reason: "This Mac's runtime and its move to the Phosphor service belong to Desktop.",
} as const

/** This Mac's runtime card belongs to Desktop. */
export const LOCAL_MACHINE_WEB = {
  'app:localMachine': localRuntime,
  'app:localMachineAction': localRuntime,
  // Desktop's Brain reads This Mac's service lanes; the browser has no local Brain.
  'app:serviceLaneSession': localRuntime,
  'app:relaunch': localRuntime,
  // Drafts This Mac's move recovered live in Desktop's own preferences.
  'app:recoveredDrafts': localRuntime,
  'app:recoveredDraftAction': localRuntime,
} as const
