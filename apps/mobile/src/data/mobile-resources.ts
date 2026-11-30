import { machineReads } from '@phosphor/host-client/machine-reads'
import { repositoryManagement } from '@phosphor/host-client/repository-management'
import { repositoryReads } from '@phosphor/host-client/repository-reads'
import { createRemoteRoutines } from '@phosphor/host-client/routines'
import { createRemoteTerminals } from '@phosphor/host-client/terminals/terminals'
import {
  createArtifactHost,
  remoteArtifactListings,
  remoteArtifactRead,
} from '@phosphor/host-client/artifacts'
import { readHostReceipt } from '@phosphor/host-client/attention'
import { readFeature } from '@phosphor/host-client/read-features'
import { parseArtifactList } from '@phosphor/shared/host-protocol-artifacts'
import { remoteLaneKey } from '@phosphor/shared/remote-host'
import type { IpcInvokeMap } from '@phosphor/shared/ipc'
import { machineApprovals } from '../native/approvals/machine'
import type { MobileConnection } from './host-transport'

type Ports = {
  connection: (id: string) => MobileConnection | undefined
  hosts: () => string[]
  label: (id: string) => string
  clientId: () => string
  selected: () => { hostId: string; laneId: string } | null
  now: () => number
  /** Local terminal ids; WebCrypto when absent (Hermes has none, so native passes it). */
  randomUUID?: () => string
}
type Pty = 'pty:attach' | 'pty:write' | 'pty:kill' | 'pty:resize' | 'pty:create'
type Routine =
  `routines:${'list' | 'save' | 'run' | 'history' | 'cancel' | 'pauseAll' | 'skipNext' | 'delete' | 'archive'}`
function terminals(p: Ports) {
  const listeners = new Set<(channel: string, value: string | number) => void>()
  const bridge = createRemoteTerminals({
    ...p,
    lane: (_window, key, workspace) => {
      const selected = p.selected(),
        c = selected && p.connection(selected.hostId)
      if (
        !selected ||
        !c ||
        key !== workspace ||
        workspace !== remoteLaneKey(selected.hostId, selected.laneId)
      )
        throw new Error('Open the terminal’s lane first.')
      return {
        hostId: selected.hostId,
        laneId: selected.laneId,
        connection: c,
        current: () =>
          p.selected() === selected &&
          p.connection(selected.hostId) === c &&
          c.snapshot().lanes.some((l) => l.laneId === selected.laneId),
      }
    },
    emit: (_window, channel, value) => {
      for (const listener of listeners) listener(channel, value)
    },
  })
  function ensureIdentity() {
    // Check before terminal.create reaches the Host; the shared bridge mints its
    // local pty handle with platform crypto after the receipt.
    if (!p.randomUUID && typeof globalThis.crypto?.randomUUID !== 'function')
      throw new Error('Terminal identity unavailable on this device.')
  }
  function route<C extends Pty>(channel: C, ...args: IpcInvokeMap[C]['args']) {
    const result = bridge.route(1, channel, args)
    if (!result) throw new Error('Terminal unavailable.')
    return result.result as Promise<IpcInvokeMap[C]['result']>
  }
  return {
    clear: () => {
      bridge.clear()
      listeners.clear()
    },
    reconcile: bridge.reconcile,
    api: {
      create: (hostId: string, laneId: string, cols: number, rows: number) => {
        ensureIdentity()
        const key = remoteLaneKey(hostId, laneId)
        return route('pty:create', key, cols, rows, key)
      },
      shell: async (hostId: string, cols: number, rows: number) => {
        ensureIdentity()
        return bridge.shell(1, hostId, cols, rows)
      },
      attach: (id: string) => route('pty:attach', id),
      write: (id: string, text: string) => route('pty:write', id, text),
      resize: (id: string, cols: number, rows: number) => route('pty:resize', id, cols, rows),
      kill: (id: string) => route('pty:kill', id),
      subscribe: (fn: (channel: string, value: string | number) => void) => {
        listeners.add(fn)
        return () => {
          listeners.delete(fn)
        }
      },
    },
  }
}
export function mobileResources(p: Ports) {
  const { connection } = p,
    routines = createRemoteRoutines(p),
    machines = machineReads(connection),
    terminal = terminals(p)
  function artifactHost(hostId: string) {
    const c = connection(hostId)
    if (!c) throw new Error('Artifact Host unavailable.')
    return createArtifactHost(hostId, p.label(hostId), c, () => connection(hostId))
  }
  async function routine<C extends Routine>(channel: C, ...args: IpcInvokeMap[C]['args']) {
    const routed = routines.route(channel, args)
    if (!routed) throw new Error('Select an enrolled routine Host.')
    return (await routed.result) as IpcInvokeMap[C]['result']
  }
  const { lane: machine, ...catalog } = machines
  return {
    clear: () => {
      terminal.clear()
      routines.clear()
    },
    reconcile: terminal.reconcile,
    api: {
      machines: catalog,
      skill: (id: string, name: string, file: string) =>
        readFeature(
          'skills:readFile',
          [`host:${id}/machine/skill:${name}`, file],
          machine(id),
        ) as Promise<IpcInvokeMap['skills:readFile']['result']>,
      repositories: repositoryReads(connection),
      folders: repositoryManagement(connection),
      terminals: terminal.api,
      routine,
      routines: (hostId: string) => routine('routines:list', `host:${hostId}`),
      approvals: machineApprovals(connection, p.now),
      receipt: (id: string, laneId: string) => readHostReceipt(connection, id, laneId),
      async artifacts(hostId: string) {
        const host = artifactHost(hostId),
          data = parseArtifactList(await host.call('artifacts.list', {}))
        if (!data) throw new Error('Unreadable artifact list.')
        return remoteArtifactListings([{ ...host, call: async () => data }])
      },
      /** Fetch this listing's bounded version set once, correlated with the reviewed revision. */
      async artifactVersions(hostId: string, key: string, revision: string) {
        const result = await remoteArtifactRead(key, [artifactHost(hostId)])
        if (!result || result.listing.revision !== revision)
          throw new Error('Artifact changed. Refresh the listing.')
        return result.artifact.versions.map((v) => ({ id: `v${v.version}`, source: v.content }))
      },
      /** Inert text for a native Text node, never an executable URL, WebView or innerHTML. */
      async artifactPreview(hostId: string, key: string, version?: number) {
        const result = await remoteArtifactRead(key, [artifactHost(hostId)])
        const entry =
          version === undefined
            ? result?.artifact.versions.at(-1)
            : result?.artifact.versions.find((v) => v.version === version)
        if (!entry) throw new Error('Artifact version unavailable.')
        return {
          kind: 'text' as const,
          title: entry.title,
          version: entry.version,
          text: entry.content,
        }
      },
    },
  }
}
