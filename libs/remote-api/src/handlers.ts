import type { HexDigest } from '@phosphor/host-client/crypto'
import { effectUnavailable, type ApprovalPort, type DeviceEffects, type NotifySink } from './ports'
import type { IpcInvokeChannel, IpcInvokeMap } from '@phosphor/shared/ipc'
import type { WebSupportedChannel } from '@phosphor/shared/ipc-web'
import { laneArchives } from '@phosphor/host-client/lane-archive'
import { laneMarks } from '@phosphor/host-client/lane-marks'
import {
  exportLaneHtml,
  laneSubagentHistory,
  laneSubagentInspect,
} from '@phosphor/host-client/lane-reads'
import { remoteSkillShare } from '@phosphor/host-client/skill-share'
import { isHostLaneMove, type createHostLaneMoves } from '@phosphor/host-client/lane-move'
import { parseLaneMoveRequest } from '@phosphor/shared/lane-move'
import { zipSkillBundle } from '@phosphor/shared/zip-store'
import { REMOTE_UNAVAILABLE } from '@phosphor/host-client/lane-ops'
import { routeRemoteWrite } from '@phosphor/host-client/write-features'
import { uploadAttachments } from '@phosphor/host-client/attachments'
import { prStatusReads } from '@phosphor/host-client/pr-status-reads'
import type { RemoteLanes, RemoteWindow } from '@phosphor/host-client/remote-lanes'
import type { RemoteControl } from './control-port'
import type { BrowserHosts } from './hosts'
import type { createBrowserResources } from './resources'
import type { createBrowserPreferences } from './preferences'
import type { createBrowserDrafts } from './drafts'
import type { createBrowserTerminals } from './terminals'
import type { createBrowserSettings } from './settings'
import type { createBrowserFileBytes } from './file-bytes'
import { opsHandlers } from './ops'

export type BrowserHandlers = {
  [C in WebSupportedChannel]: (
    ...args: IpcInvokeMap[C]['args']
  ) => IpcInvokeMap[C]['result'] | Promise<IpcInvokeMap[C]['result']>
}
const SAVE_REFUSED = 'This device can’t keep files.'
/** Export keeps a Host skill on this device: validated and zipped in the page, then downloaded. */
function saveSkillBundle(bundle: unknown, save: DeviceEffects['save']) {
  if (!save) throw new Error(SAVE_REFUSED)
  const { fileName, data } = zipSkillBundle(bundle)
  const saved = save(fileName, data)
  const outcome = { savedTo: fileName }
  return saved ? saved.then(() => outcome) : outcome
}
/** Machine catalogues and skill sharing: no lane is needed. The browser has no 'local'. */
function machineHandlers(
  machines: ReturnType<typeof createBrowserResources>['machines'],
  connection: BrowserHosts['connection'],
  save: () => DeviceEffects['save'],
) {
  const share = remoteSkillShare(connection)
  return {
    'hosts:models': machines.models,
    'hosts:commands': machines.commands,
    'hosts:claude': machines.claude,
    'hosts:claudeUsage': machines.claudeUsage,
    'hosts:providers': machines.providers,
    'hosts:telemetry': machines.telemetry,
    'hosts:skills': machines.skills,
    'hosts:skillExport': (source) => share.export(source.machine, source.name),
    'hosts:skillInstall': (machine, bundle, overwrite) =>
      share.install(machine, bundle, overwrite === true),
    'skills:saveBundle': (bundle) => saveSkillBundle(bundle, save()),
  } satisfies Partial<BrowserHandlers>
}
const LANE_CANNOT_MOVE = 'This lane cannot move.'
/**
 * "Move to…" between Hosts, or between folders of one, relayed through the page's memory.
 * The browser has no This Mac, so a request with `local` on either end is refused as malformed.
 */
function laneMoveHandlers(moves: () => ReturnType<typeof createHostLaneMoves>) {
  const parse = (value: unknown) => {
    const request = parseLaneMoveRequest(value)
    if (!request || !isHostLaneMove(request)) throw new Error(LANE_CANNOT_MOVE)
    return request
  }
  return {
    'hosts:laneMovePlan': (request) => moves().plan(parse(request)),
    'hosts:laneMove': (request) => moves().move(parse(request)),
  } satisfies Partial<BrowserHandlers>
}
/** The Host's folder dialog; the folders are the Host's, so the browser can browse them too. */
function folderHandlers(folders: ReturnType<typeof createBrowserResources>['folders']) {
  return {
    'hosts:listFolders': folders.folders,
    'hosts:createFolder': folders.createFolder,
    'hosts:addRepository': folders.add,
    'hosts:removeRepository': folders.remove,
    'hosts:orderRepositories': folders.order,
  } satisfies Partial<BrowserHandlers>
}
/** A Host's GitHub reads: PRs by branch per repository, and by number on a `host:` machine. */
function githubHandlers(
  repositories: ReturnType<typeof createBrowserResources>['repositories'],
  hosts: BrowserHosts,
) {
  const prStatus = prStatusReads(hosts.connection)
  return {
    'gh:prsForRepo': repositories.pullRequests,
    'gh:prSummaries': prStatus.summaries,
    'gh:prDetail': prStatus.detail,
  } satisfies Partial<BrowserHandlers>
}
/** Host shells: lane terminals, the Machine page's shell and provider sign-in. */
function terminalHandlers(terminals: ReturnType<typeof createBrowserTerminals>['handlers']) {
  return {
    'pty:create': (...args) => terminals['pty:create'](...args),
    'pty:attach': (...args) => terminals['pty:attach'](...args),
    'pty:write': (...args) => terminals['pty:write'](...args),
    'pty:resize': (...args) => terminals['pty:resize'](...args),
    'pty:kill': (...args) => terminals['pty:kill'](...args),
    'hosts:machineShell': (...args) => terminals['hosts:machineShell'](...args),
    'hosts:providerLogin': (...args) => terminals['hosts:providerLogin'](...args),
    'hosts:machineTask': (...args) => terminals['hosts:machineTask'](...args),
  } satisfies Partial<BrowserHandlers>
}
/** Host machine settings, after the explicit configuration access request. */
function settingsHandlers(settings: () => ReturnType<typeof createBrowserSettings>) {
  return {
    'hosts:settingsAccess': (...args) => settings().access(...args),
    'hosts:settingsRead': (...args) => settings().read(...args),
    'hosts:settingsPatch': (...args) => settings().patch(...args),
    'hosts:settingsCheck': (...args) => settings().check(...args),
    'hosts:claudeAccount': (...args) => settings().moveAccount(...args),
  } satisfies Partial<BrowserHandlers>
}
/** Lanes this tab opened, by handle: pi commands, Host reads and writes. The tab is window 1. */
function laneHandlers(
  lanes: RemoteLanes,
  fileBytes: () => ReturnType<typeof createBrowserFileBytes>,
  connection: Parameters<typeof laneArchives>[0],
  digest: HexDigest,
  approvals?: ApprovalPort,
) {
  return {
    ...laneWriteHandlers(lanes, digest),
    ...archiveHandlers(connection),
    'hosts:fileDownload': (request) => fileBytes().download(request),
    'hosts:fileDownloadCancel': (id) => fileBytes().cancel(id),
    'hosts:filePreviewUrl': (request) => fileBytes().previewUrl(request),
    'hosts:exportLaneHtml': (id) => lanes.onLane(1, id, exportLaneHtml),
    'hosts:subagentHistory': (id) => lanes.onLane(1, id, laneSubagentHistory),
    'hosts:subagentInspect': (id, request) => lanes.onLane(1, id, laneSubagentInspect(request)),
    'pi:command': (id, command) => lanes.command(1, id, command),
    'pi:extensionUiResponse': (id, response) =>
      approvals ? approvals.dialog(id, response) : lanes.respond(1, id, response),
    'pi:disposeSession': (id) => lanes.dispose(1, id),
    'pi:listLiveSessions': () => lanes.list(1),
  } satisfies Partial<BrowserHandlers>
}
/**
 * Host file writes and uploads through the focused lane's write port, as Desktop routes them.
 * The port rechecks focus, `workspaces.write`, `sessions.control` and the control fence; a
 * path that is not a Host path is refused.
 */
function laneWriteHandlers(lanes: RemoteLanes, digest: HexDigest) {
  async function write<C extends IpcInvokeChannel>(channel: C, args: IpcInvokeMap[C]['args']) {
    const routed = routeRemoteWrite(channel, args, (key) => lanes.readLane(1, key))
    if (!routed) throw new Error(REMOTE_UNAVAILABLE)
    return (await routed.result) as IpcInvokeMap[C]['result']
  }
  return {
    'fs:writeFile': (...args) => write('fs:writeFile', args),
    'fs:createFile': (...args) => write('fs:createFile', args),
    'fs:createDir': (...args) => write('fs:createDir', args),
    'fs:rename': (...args) => write('fs:rename', args),
    'fs:trash': (...args) => write('fs:trash', args),
    'fs:transfer': (...args) => write('fs:transfer', args),
    'hosts:uploadAttachments': async (id, files) => {
      const lane = lanes.readLane(1, id)
      if (!lane) throw new Error(REMOTE_UNAVAILABLE)
      return uploadAttachments(files, lane, digest)
    },
  } satisfies Partial<BrowserHandlers>
}
/** Browser-local clipboard access and validated, allowlisted device preferences. */
function preferenceHandlers(prefs: ReturnType<typeof createBrowserPreferences>) {
  return {
    'app:setTheme': prefs.theme,
    'app:setFontPrefs': prefs.fonts,
    'app:setModelPicks': prefs.models,
    'app:setLanePrefs': prefs.lanes,
    'app:setSessionOrder': prefs.sessionOrder,
    'app:setCollapsedWorkspaces': prefs.collapsedWorkspaces,
    'app:setWorktreePrefs': prefs.worktrees,
  } satisfies Partial<BrowserHandlers>
}
/** Other tabs hear only once this sign-out settles, so their own session check sees its result. */
async function signOut(control: RemoteControl, broadcast: () => void) {
  const result = await control.signOut()
  try {
    broadcast()
  } catch {
    // Cross-tab delivery cannot undo the local sign-out.
  }
  return result
}
function archiveHandlers(connection: Parameters<typeof laneArchives>[0]) {
  const archives = laneArchives(connection)
  return {
    'hosts:archiveLane': archives.archive,
    'hosts:archives': archives.list,
    'hosts:restoreArchive': archives.restore,
    'hosts:purgeArchive': archives.purge,
  }
}
/** The one rule for opening a link outside the app: HTTPS with no userinfo; throws otherwise. */
export function externalUrl(value: string): string {
  const url = new URL(value)
  if (url.protocol !== 'https:' || url.username || url.password)
    throw new Error('Only HTTPS links can be opened.')
  return url.href
}

/** What the handlers are built over: the page's adapter services, each owned by index.ts. */
export interface BrowserHandlerPorts {
  control: RemoteControl
  hosts: BrowserHosts
  lanes: RemoteLanes
  laneWindow: () => RemoteWindow
  resources: ReturnType<typeof createBrowserResources>
  terminals: ReturnType<typeof createBrowserTerminals>['handlers']
  settings: ReturnType<typeof createBrowserSettings>
  prefs: ReturnType<typeof createBrowserPreferences>
  drafts: ReturnType<typeof createBrowserDrafts>
  laneMoves: ReturnType<typeof createHostLaneMoves>
  fileBytes: ReturnType<typeof createBrowserFileBytes>
  push?: {
    project(view: ReturnType<BrowserHosts['snapshot']>): ReturnType<BrowserHosts['snapshot']>
  }
  effects: DeviceEffects
  notify: NotifySink['notify']
  digest: HexDigest
  approvals?: ApprovalPort
  broadcastLogout: () => void
  machinesChanged: () => void
}
function directoryHandlers(ports: BrowserHandlerPorts) {
  const { control, hosts } = ports
  async function directoryMutation<T>(request: Promise<T>): Promise<T> {
    const result = await request
    await hosts.refresh().catch(() => {})
    ports.machinesChanged()
    return result
  }
  return {
    'control:machines': hosts.refresh,
    'control:lookupEnrollment': control.lookup,
    'control:approveEnrollment': (code, label) => directoryMutation(control.approve(code, label)),
    'control:renameMachine': (id, label) => directoryMutation(control.rename(id, label)),
    'control:removeMachine': (id) => directoryMutation(control.remove(id)),
    'control:setMachineReach': (id, enabled) =>
      directoryMutation(control.setMachineReach(id, enabled)),
  } satisfies Partial<BrowserHandlers>
}

export function createBrowserHandlers(ports: BrowserHandlerPorts): BrowserHandlers {
  const { control, hosts, lanes, resources, prefs, drafts } = ports
  const marks = laneMarks(hosts.connection)
  const read = <C extends WebSupportedChannel>(channel: C, args: IpcInvokeMap[C]['args']) =>
    resources.read(channel, args) as Promise<IpcInvokeMap[C]['result']>
  const routine = <C extends WebSupportedChannel>(channel: C, args: IpcInvokeMap[C]['args']) =>
    resources.routine(channel, args) as Promise<IpcInvokeMap[C]['result']>
  return {
    'account:get': control.view,
    'account:signIn': control.signIn,
    'account:signOut': () => signOut(control, ports.broadcastLogout),
    ...directoryHandlers(ports),
    ...machineHandlers(resources.machines, hosts.connection, () => ports.effects.save),
    ...opsHandlers(hosts.connection, ports.approvals),
    ...folderHandlers(resources.folders),
    ...terminalHandlers(ports.terminals),
    ...settingsHandlers(() => ports.settings),
    ...githubHandlers(resources.repositories, hosts),
    'hosts:repositoryFiles': resources.repositories.list,
    'hosts:repositoryFile': resources.repositories.read,
    'hosts:snapshot': () => (ports.push ? ports.push.project(hosts.snapshot()) : hosts.snapshot()),
    'hosts:reconnect': hosts.reconnect,
    'hosts:setFocusedLane': (target) => lanes.setFocused(1, target),
    'hosts:openLane': (host, lane) => lanes.open(ports.laneWindow(), host, lane),
    'hosts:createLane': (host, input) => lanes.create(ports.laneWindow(), host, input),
    'hosts:stopLane': (host, lane) => lanes.action(host, lane, 'lane.stop'),
    'hosts:resumeLane': (host, lane) => lanes.action(host, lane, 'lane.resume'),
    'hosts:takeControl': (host, lane, options) => {
      if (options === undefined) return lanes.action(host, lane, 'control.take')
      if (options?.ifUnheld !== true || !hosts.connection(host)?.snapshot().warmOnOpen)
        throw new Error(REMOTE_UNAVAILABLE)
      return lanes.action(host, lane, { type: 'control.take', ifUnheld: true })
    },
    'hosts:releaseControl': (host, lane) => lanes.action(host, lane, 'control.release'),
    'hosts:markRead': (host, lane) => lanes.action(host, lane, 'lane.markRead'),
    ...laneHandlers(lanes, () => ports.fileBytes, hosts.connection, ports.digest, ports.approvals),
    ...laneMoveHandlers(() => ports.laneMoves),
    'hosts:setLaneMarks': marks.set,
    'hosts:deleteLane': (host, lane, options) => resources.folders.deleteLane(host, lane, options),
    'fs:listFiles': (key) => read('fs:listFiles', [key]),
    'fs:readFile': (key) => read('fs:readFile', [key]),
    'git:statusMap': (key) => read('git:statusMap', [key]),
    'git:showFileAt': (key, ref, path) => read('git:showFileAt', [key, ref, path]),
    'skills:list': (key) => read('skills:list', [key]),
    'skills:readFile': (key, path) => read('skills:readFile', [key, path]),
    'artifacts:forSession': resources.sessionArtifacts,
    'artifacts:list': (paths) => {
      if (
        !Array.isArray(paths) ||
        paths.length > 2000 ||
        paths.some(
          (path) =>
            typeof path !== 'string' || (!path.startsWith('host:') && !path.startsWith('remote-')),
        )
      )
        throw new Error('Local artifact paths are unavailable.')
      return resources.artifacts()
    },
    'artifacts:read': resources.artifact,
    'artifacts:stageHtml': (...args) => (ports.effects.stageHtml ?? effectUnavailable)(...args),
    'routines:list': (machine) => routine('routines:list', [machine]),
    'routines:save': (...args) => routine('routines:save', args),
    'routines:history': (...args) => routine('routines:history', args),
    'routines:run': (...args) => routine('routines:run', args),
    'routines:cancel': (...args) => routine('routines:cancel', args),
    'routines:skipNext': (...args) => routine('routines:skipNext', args),
    'routines:archive': (...args) => routine('routines:archive', args),
    'routines:delete': (...args) => routine('routines:delete', args),
    'routines:pauseAll': (...args) => routine('routines:pauseAll', args),
    'app:getPrefs': async () => ({ ...(await prefs.read()), drafts: drafts.snapshot() }),
    'app:setDraft': drafts.set,
    'app:clearDraft': drafts.clear,
    'app:writeDraftBlob': drafts.writeBlob,
    'app:readDraftBlob': drafts.readBlob,
    'app:deleteDraftBlob': drafts.deleteBlob,
    'app:sweepDrafts': drafts.sweep,
    ...preferenceHandlers(prefs),
    'clipboard:readImage': () => (ports.effects.readImage ?? effectUnavailable)(),
    'clipboard:writeImage': (image) => (ports.effects.writeImage ?? effectUnavailable)(image),
    'app:notify': (notice) => ports.notify(notice),
    'app:resumeTarget': () => ({ kind: 'none' }),
    'app:openExternal': (value) => ports.effects.openExternal(externalUrl(value)),
  }
}
