import type { IpcInvokeChannel } from '@phosphor/shared/ipc'
import { IPC_WEB, type WebSupportedChannel } from '@phosphor/shared/ipc-web'
import { ATTACHMENT_LIMITS } from '@phosphor/shared/host-protocol-attachments'
import * as d from './decoders'
import type { ArgDecoder } from './decoders'

/**
 * The account phase a row needs (STATE.md). `any` is the signed-out set; `signed-in` waits for
 * a client registration; `ready` needs this install's Control client.
 */
export type AccountPhase = 'any' | 'signed-in' | 'ready'

/** One Expo realm decision per IPC channel (contract §1). Reasons are user-facing text. */
export type ExpoAdmission =
  /** Forwarded to the trusted adapter after its decoder. */
  | { kind: 'admit'; decode: ArgDecoder; phase: AccountPhase }
  /** Served by broker code before the adapter (the adapter refuses it). */
  | { kind: 'broker'; decode: ArgDecoder; phase: AccountPhase }
  /** Served inside the realm; never on the bridge. */
  | { kind: 'realm' }
  | { kind: 'refuse'; reason: string }

export const SIGN_IN_FIRST = 'Sign in to continue.'
export const UNKNOWN_CHANNEL = 'Unknown channel.'
export const NO_TERMINAL = 'Terminals aren’t available in the phone app.'
export const NO_FILE_WRITES = 'File editing isn’t available in the phone app.'
export const NO_CONFIGURE = 'Machine settings are managed on Desktop or in the browser.'
export const NO_LIVE_HTML = 'Live HTML previews aren’t available in the phone app.'
export const ATTACHMENTS_TOO_LARGE = 'Attachments over 16 MB can’t be sent from the phone yet.'

const admit = (decode: ArgDecoder, phase: AccountPhase = 'ready') =>
  ({ kind: 'admit', decode, phase }) as const
const anyPhase = (decode: ArgDecoder) => admit(decode, 'any')
const refuse = (reason: string) => ({ kind: 'refuse', reason }) as const
const realm = { kind: 'realm' } as const

const host = d.args(d.key)
const hostLane = d.args(d.key, d.key)
const handle = d.args(d.key)
const anyRecord = d.args(d.record)

/** Account and Control: machine management works on the phone (decisions Q6). */
const ACCOUNT = {
  'account:get': anyPhase(d.none),
  'account:signIn': anyPhase(d.none),
  'account:signOut': anyPhase(d.none),
  'control:machines': admit(d.none, 'signed-in'),
  'control:lookupEnrollment': admit(d.args(d.str(64))),
  'control:approveEnrollment': admit(d.args(d.str(64), d.str(256))),
  'control:renameMachine': admit(d.args(d.key, d.str(256))),
  'control:removeMachine': admit(d.args(d.key)),
  'control:setMachineReach': admit(d.args(d.key, d.bool)),
} as const

/** Host directory, lanes, folders and lane moves. */
const LANES = {
  'hosts:snapshot': admit(d.none),
  'hosts:reconnect': admit(host),
  'hosts:setFocusedLane': admit(d.focusTarget),
  'hosts:openLane': admit(hostLane),
  'hosts:createLane': admit(d.args(d.key, d.record)),
  'hosts:stopLane': admit(hostLane),
  'hosts:resumeLane': admit(hostLane),
  'hosts:takeControl': admit(d.args(d.key, d.key, d.opt(d.record))),
  'hosts:releaseControl': admit(hostLane),
  'hosts:markRead': admit(hostLane),
  'hosts:setLaneMarks': admit(d.args(d.key, d.key, d.record)),
  'hosts:deleteLane': admit(d.args(d.key, d.key, d.record)),
  'hosts:archiveLane': admit(hostLane),
  'hosts:archives': admit(d.args(d.key, d.opt(d.bool))),
  'hosts:restoreArchive': admit(hostLane),
  'hosts:purgeArchive': admit(d.args(d.key, d.key, d.bool)),
  // Repository registration for the new-lane picker; not machine configure.
  'hosts:listFolders': admit(d.args(d.key, d.opt(d.str()), d.opt(d.bool))),
  'hosts:addRepository': admit(d.args(d.key, d.str())),
  'hosts:createFolder': admit(d.args(d.key, d.str())),
  'hosts:removeRepository': admit(hostLane),
  'hosts:orderRepositories': admit(d.args(d.key, d.list(d.key, 200))),
  'hosts:laneMovePlan': admit(anyRecord),
  'hosts:laneMove': admit(anyRecord),
} as const

/** Lane reads, downloads, previews and uploads. Bytes for saves never cross to the realm. */
const LANE_READS = {
  'hosts:exportLaneHtml': admit(handle),
  'hosts:subagentHistory': admit(handle),
  'hosts:subagentInspect': admit(d.args(d.key, d.record)),
  'hosts:fileDownload': admit(anyRecord),
  'hosts:fileDownloadCancel': admit(d.args(d.key)),
  'hosts:filePreviewUrl': admit(anyRecord),
  'hosts:uploadAttachments': admit(d.attachments(ATTACHMENT_LIMITS.files)),
  'pi:command': admit(d.piCommand),
  'pi:extensionUiResponse': admit(d.extensionUiResponse),
  'pi:disposeSession': admit(handle),
  'pi:listLiveSessions': admit(d.none),
  'ops:run': admit(d.opsRun),
} as const

/** Machine catalogues, repository reads and Routines on a Host. */
const MACHINE_READS = {
  'hosts:models': admit(host),
  'hosts:commands': admit(d.args(d.key, d.opt(d.key))),
  'hosts:claude': admit(host),
  'hosts:claudeUsage': admit(d.args(d.key, d.opt(d.key), d.opt(d.bool))),
  'hosts:providers': admit(host),
  'hosts:telemetry': admit(host),
  'hosts:skills': admit(host),
  'hosts:repositoryFiles': admit(hostLane),
  'hosts:repositoryFile': admit(d.args(d.key, d.key, d.str())),
  'hosts:skillExport': admit(anyRecord),
  'routines:list': admit(d.args(d.opt(d.key))),
  'routines:save': admit(d.args(d.record, d.opt(d.key), d.opt(d.num), d.opt(d.key))),
  'routines:history': admit(d.args(d.key, d.num)),
  'routines:run': admit(hostLane),
  'routines:cancel': admit(d.args(d.key)),
  'routines:skipNext': admit(d.args(d.key)),
  'routines:archive': admit(d.args(d.key)),
  'routines:delete': admit(d.args(d.key)),
  'routines:pauseAll': admit(d.args(d.opt(d.key))),
  'fs:listFiles': admit(d.args(d.str())),
  'fs:readFile': admit(d.args(d.str())),
  'git:statusMap': admit(d.args(d.str())),
  'git:showFileAt': admit(d.args(d.str(), d.str(), d.str())),
  'skills:list': admit(d.args(d.opt(d.str()))),
  'skills:readFile': admit(d.args(d.str(), d.str())),
  'gh:prsForRepo': admit(d.args(d.str(), d.opt(d.record))),
  'gh:prSummaries': admit(d.args(d.list(d.record, 200), d.opt(d.record), d.opt(d.key))),
  'gh:prDetail': admit(d.args(d.record, d.opt(d.record), d.opt(d.key))),
  'artifacts:forSession': admit(d.args(d.str())),
  'artifacts:list': admit(d.args(d.list(d.str(), 2000))),
  'artifacts:read': admit(d.args(d.str())),
} as const

/** Device preferences, drafts (broker memory) and effects. */
const APP = {
  'app:getPrefs': anyPhase(d.none),
  'app:setTheme': anyPhase(d.args(d.str(16))),
  'app:resumeTarget': anyPhase(d.none),
  'app:openExternal': anyPhase(d.args(d.str(2048))),
  'app:notify': anyPhase(anyRecord),
  'app:setSessionOrder': admit(d.args(d.list(d.str(), 2000))),
  'app:setLanePrefs': admit(anyRecord),
  'app:setModelPicks': admit(anyRecord),
  'app:setFontPrefs': admit(anyRecord),
  'app:setWorktreePrefs': admit(anyRecord),
  'app:setCollapsedWorkspaces': admit(d.args(d.list(d.str(), 2000))),
  'app:setDraft': admit(anyRecord),
  'app:clearDraft': admit(d.args(d.str())),
  'app:writeDraftBlob': admit(d.args(d.key, (v) => typeof v === 'string')),
  'app:readDraftBlob': admit(d.args(d.key)),
  'app:deleteDraftBlob': admit(d.args(d.key)),
  'app:sweepDrafts': admit(d.none),
  'skills:saveBundle': admit(anyRecord),
  'clipboard:writeImage': realm,
  'clipboard:readImage': realm,
} as const

/** PWA-supported rows Expo v1 refuses (decisions Q1/Q5, Q8). */
const REFUSED = {
  'pty:create': refuse(NO_TERMINAL),
  'pty:attach': refuse(NO_TERMINAL),
  'pty:write': refuse(NO_TERMINAL),
  'pty:resize': refuse(NO_TERMINAL),
  'pty:kill': refuse(NO_TERMINAL),
  'hosts:machineShell': refuse(NO_TERMINAL),
  'hosts:machineTask': refuse(NO_TERMINAL),
  'hosts:providerLogin': refuse(NO_TERMINAL),
  'fs:writeFile': refuse(NO_FILE_WRITES),
  'fs:createFile': refuse(NO_FILE_WRITES),
  'fs:createDir': refuse(NO_FILE_WRITES),
  'fs:rename': refuse(NO_FILE_WRITES),
  'fs:trash': refuse(NO_FILE_WRITES),
  'fs:transfer': refuse(NO_FILE_WRITES),
  'hosts:settingsAccess': refuse(NO_CONFIGURE),
  'hosts:settingsRead': refuse(NO_CONFIGURE),
  'hosts:settingsPatch': refuse(NO_CONFIGURE),
  'hosts:settingsCheck': refuse(NO_CONFIGURE),
  'hosts:claudeAccount': refuse(NO_CONFIGURE),
  'hosts:skillInstall': refuse(NO_CONFIGURE),
  'artifacts:stageHtml': refuse(NO_LIVE_HTML),
} as const

/**
 * Every channel the PWA supports needs an Expo row here, or this fails to compile; a channel the
 * PWA refuses inherits that refusal unless a row overrides it (only `account:cancelSignIn`).
 */
const EXPO_DECISIONS = {
  ...ACCOUNT,
  ...LANES,
  ...LANE_READS,
  ...MACHINE_READS,
  ...APP,
  ...REFUSED,
  'account:cancelSignIn': { kind: 'broker', decode: d.none, phase: 'any' },
} satisfies Record<WebSupportedChannel, ExpoAdmission> &
  Partial<Record<IpcInvokeChannel, ExpoAdmission>>

function inherited(channel: IpcInvokeChannel): ExpoAdmission {
  const own: Partial<Record<IpcInvokeChannel, ExpoAdmission>> = EXPO_DECISIONS
  const decided = own[channel]
  if (decided) return decided
  const web = IPC_WEB[channel]
  return refuse(web.kind === 'unsupported' ? web.reason : UNKNOWN_CHANNEL)
}

/** The full matrix: one row for every IPC channel. */
export const EXPO_CHANNELS: Readonly<Record<IpcInvokeChannel, ExpoAdmission>> = Object.freeze(
  Object.fromEntries(
    (Object.keys(IPC_WEB) as IpcInvokeChannel[]).map((channel) => [channel, inherited(channel)]),
  ) as Record<IpcInvokeChannel, ExpoAdmission>,
)

/** The row for a name off the wire; anything not an IPC channel is refused. */
export function expoAdmission(channel: string): ExpoAdmission {
  return Object.hasOwn(EXPO_CHANNELS, channel)
    ? EXPO_CHANNELS[channel as IpcInvokeChannel]
    : refuse(UNKNOWN_CHANNEL)
}
