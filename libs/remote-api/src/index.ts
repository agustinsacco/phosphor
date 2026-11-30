import { hostBrain } from '@phosphor/host-client/brain'
import { createBrowserBrain } from './brain'
import { createBrowserAttention } from './attention'
import { createRemoteLanes } from '@phosphor/host-client/remote-lanes'
import { createHostLaneMoves } from '@phosphor/host-client/lane-move'
import { createBrowserHosts, type BrowserHosts } from './hosts'
import { createBrowserEvents } from './events'
import { createBrowserPreferences } from './preferences'
import { createBrowserResources } from './resources'
import { createBrowserHandlers } from './handlers'
import { createBrowserTerminals } from './terminals'
import { createBrowserSettings } from './settings'
import { createBrowserDrafts } from './drafts'
import { createBrowserFileBytes } from './file-bytes'

import { sha256Hex, type HexDigest } from '@phosphor/host-client/crypto'
import type { ControlEvents } from './control-port'
import type { RemoteApiOptions } from './options'
import { createInvoke } from './invoke'
import { browserSurface, tabWindow } from './surface'

export { DIRECTORY_POLL_MS } from './hosts'
export { externalUrl } from './handlers'
export type { RemoteApiOptions } from './options'
export type { RemoteControl, ControlEvents } from './control-port'
export type { HashPort, IdentityCrypto, DeviceEffects, NotifySink, ApprovalPort } from './ports'
export type { PreferenceStorage } from './preferences'

/**
 * "Move to…" between Hosts with this browser's branch prefix. A move's bundle lives only in the
 * page's memory; invalidation (an owner change, sign-out, dispose) aborts it.
 */
const browserLaneMoves = (
  hosts: BrowserHosts,
  prefs: ReturnType<typeof createBrowserPreferences>,
  digest: HexDigest,
) =>
  createHostLaneMoves({
    connection: hosts.connection,
    digest,
    label: hosts.label,
    branchPrefix: async () => (await prefs.read()).worktrees.branchPrefix,
  })

/** One account-then-directory refresh at a time; none once the adapter has stopped. */
function singleRefresh(
  control: { refresh(): Promise<unknown> },
  hosts: { refresh(): Promise<unknown> },
  isStopped: () => boolean,
): () => Promise<void> {
  let refreshing: Promise<void> | undefined
  return () => {
    if (isStopped()) return Promise.resolve()
    return (refreshing ??= (async () => {
      await control.refresh()
      if (!isStopped()) await hosts.refresh()
    })().finally(() => {
      refreshing = undefined
    }))
  }
}

/** Compose the trusted adapter before installing its IPC/event surface. */
export function createRemoteApi(options: RemoteApiOptions) {
  const isStopped = () => stopped
  const events = createBrowserEvents()
  const digest: HexDigest = (bytes) => sha256Hex(bytes, options.hash)
  const prefs = createBrowserPreferences(options.storage, options.ownerChanged, digest)
  let stopped = false
  const controlEvents: ControlEvents = {
    changed: (view) => {
      events.emit('account', view)
      events.emit('machines', undefined)
    },
    invalidate: (owner) => {
      laneMoves.abort()
      fileBytes.clear()
      if (!stopped) options.onInvalidate?.(owner)
      terminals.clear()
      lanes.clear()
      hosts.clear()
      resources.clear()
      void prefs.adoptOwner(owner)
      drafts.clearOwner()
      events.clearSessions()
      attention.clear()
    },
  }
  const control = options.control(controlEvents)
  const attention = createBrowserAttention({
    notify: options.notifications.attention,
    connection: (hostId) => hosts.connection(hostId),
    label: (hostId) => hosts.label(hostId),
    publish: (notice) => events.emit('attention', notice),
    generation: () => (stopped ? undefined : control.generation()),
  })
  const drafts = createBrowserDrafts(() => control.session() !== null)
  const hosts = createBrowserHosts({
    control,
    socket: options.socket,
    identity: options.identity,
    hash: options.hash,
    checkGrant: options.checkGrant,
    changed: () => {
      lanes.reconcile()
      terminals.reconcile()
      events.emit('hosts', undefined)
      options.onHostsChanged?.()
    },
    resourceChanged: (event) => events.emit('hostResource', event),
    routinesChanged: (hostId) => events.emit('routines', { machine: `host:${hostId}` }),
    attention: attention.receive,
  })
  const lanes = createRemoteLanes({
    identity: options.identity,
    connection: hosts.connection,
    present: hosts.present,
    label: hosts.label,
    changed: () => events.emit('hosts', undefined),
  })
  const laneMoves = browserLaneMoves(hosts, prefs, digest)
  const resources = createBrowserResources(hosts, lanes)
  const fileBytes = createBrowserFileBytes({
    lanes,
    effects: options.effects,
    progress: (progress) => {
      if (!stopped) events.emit('file-download', progress)
    },
  })
  const terminals = createBrowserTerminals({
    hosts,
    lanes,
    control,
    events,
    randomUUID: options.identity.randomUUID,
  })
  const handlers = createBrowserHandlers({
    control,
    hosts,
    lanes,
    resources,
    terminals: terminals.handlers,
    settings: createBrowserSettings({ control, hosts }),
    prefs,
    drafts,
    laneMoves,
    fileBytes,
    push: options.hostView,
    laneWindow: () => tabWindow(control, events, isStopped),
    effects: options.effects,
    notify: options.notifications.notify,
    digest,
    approvals: options.approvals,
    broadcastLogout: options.broadcastLogout ?? (() => {}),
    machinesChanged: () => events.emit('machines', undefined),
  })
  const brain = createBrowserBrain({
    connection: hosts.connection,
    owner: () => (!stopped && control.session() ? control.generation() : undefined),
    client: hostBrain(hosts.connection),
    grants: hosts,
    reconnect: hosts.reconnect,
    approvals: options.approvals,
  })
  const api = browserSurface(
    createInvoke(control, hosts, lanes, handlers, isStopped),
    events,
    options.platform,
    brain,
  )
  const refresh = singleRefresh(control, hosts, isStopped)
  return {
    api,
    refresh,
    hosts,
    /** Window 1's lane projection, for a trusted reviewer that reads dialogs by reference. */
    lanes,
    control,
    hostsChanged: () => events.emit('hosts', undefined),
    dispose(beforeClear?: () => void) {
      if (stopped) return
      stopped = true
      beforeClear?.()
      control.dispose()
      fileBytes.clear()
      terminals.clear()
      hosts.dispose()
      lanes.clear()
      resources.clear()
      events.clear()
    },
  }
}
