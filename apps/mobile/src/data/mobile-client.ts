import { createFailureText, settledReceipt } from '@phosphor/host-client/lane-ops'
import type { HostConnectionSnapshot } from '@phosphor/host-client/connection'
import type { AttentionEvent, LaneOp } from '@phosphor/shared/host-protocol'
import type { RemoteLaneCreate } from '@phosphor/shared/ipc'
import { createMobileHost, type MobileHostPorts, type MobileMachine } from './host-transport'
import { MobileLaneStream, type MobileLaneView } from './lane-view'
import { laneActions, validateLaneCommand } from './lane-actions'
import { mobileResources } from './mobile-resources'

export type EnrolledMachine = MobileMachine & { readonly label: string }
export type MobileClientPorts = Omit<
  MobileHostPorts,
  'machine' | 'changed' | 'onResourceChanged' | 'onRoutinesChanged'
>
export interface MobileSnapshot {
  revision: number
  resourceRevision: number
  hosts: readonly { id: string; label: string; view: HostConnectionSnapshot | null }[]
  lane: MobileLaneView | null
  attention: readonly (AttentionEvent & { hostId: string })[]
}
class AccountClient {
  private entries = new Map<
    string,
    { machine: EnrolledMachine; host: ReturnType<typeof createMobileHost> }
  >()
  private stream: MobileLaneStream | null = null
  private listeners = new Set<() => void>()
  private snapshot: MobileSnapshot = {
    hosts: [],
    lane: null,
    attention: [],
    revision: 0,
    resourceRevision: 0,
  }
  private resourceRevision = 0
  private disposed = false
  private queued = false
  private now: () => number
  private features: ReturnType<typeof mobileResources>
  readonly resources: ReturnType<typeof mobileResources>['api']
  constructor(private ports: MobileClientPorts) {
    this.ports = { ...ports, session: { ...ports.session } }
    this.now = ports.now ?? Date.now
    this.features = mobileResources({
      connection: this.connection,
      hosts: () => [...this.entries.keys()],
      label: this.label,
      selected: () => this.stream,
      clientId: () => this.ports.session.clientId,
      now: this.now,
      randomUUID: () => this.ports.identity.randomUUID(),
    })
    this.resources = this.features.api
  }
  private connection = (id: string) => this.entries.get(id)?.host.connection() ?? undefined
  private label = (id: string) => this.entries.get(id)?.machine.label ?? id
  getSnapshot = () => this.snapshot
  subscribe = (fn: () => void) => {
    if (!this.disposed) this.listeners.add(fn)
    return () => {
      this.listeners.delete(fn)
    }
  }
  private refresh = () => {
    if (this.disposed) return
    this.stream?.reconcile(this.connection(this.stream.hostId))
    this.features.reconcile()
    const attention: MobileSnapshot['attention'][number][] = []
    const hosts = [...this.entries.values()].map(({ machine, host }) => {
      const c = host.connection(),
        view = c?.snapshot() ?? null
      if (view?.state === 'ready' && view.capabilities.includes('sessions.read'))
        for (const { event } of c!.attention()) attention.push({ ...event, hostId: machine.id })
      else if (view) {
        view.repositories = []
        view.lanes = []
        if (view.state !== 'ready') view.capabilities = []
      }
      return { id: machine.id, label: machine.label, view }
    })
    this.snapshot = {
      revision: this.snapshot.revision + 1,
      resourceRevision: this.resourceRevision,
      hosts,
      lane: this.stream?.view() ?? null,
      attention: attention.sort((a, b) => b.at.localeCompare(a.at)),
    }
    for (const fn of this.listeners) fn()
  }
  private changed = () => {
    if (this.disposed || this.queued) return
    this.queued = true
    queueMicrotask(() => {
      this.queued = false
      this.refresh()
    })
  }
  private resourceChanged = () => {
    this.resourceRevision++
    this.changed()
  }
  setMachines = (machines: readonly EnrolledMachine[]) => {
    if (this.disposed) throw new Error('Signed out.')
    const ids = new Set(machines.map((m) => m.id))
    if (ids.size !== machines.length || ids.size > 32) throw new Error('Invalid machine directory.')
    for (const [id, entry] of this.entries) {
      const next = machines.find((m) => m.id === id)
      if (
        next &&
        next.endpoint === entry.machine.endpoint &&
        next.keyFingerprint === entry.machine.keyFingerprint
      ) {
        entry.machine = { ...next }
        continue
      }
      if (this.stream?.hostId === id) {
        this.stream.close()
        this.stream = null
      }
      this.entries.delete(id)
      entry.host.dispose()
    }
    for (const machine of machines)
      if (!this.entries.has(machine.id)) {
        const host = createMobileHost({
          ...this.ports,
          machine,
          onResourceChanged: this.resourceChanged,
          onRoutinesChanged: this.resourceChanged,
          changed: this.changed,
        })
        this.entries.set(machine.id, { machine: { ...machine }, host })
      }
    this.refresh()
  }
  selectLane = (hostId: string, laneId: string) => {
    if (!this.entries.has(hostId)) throw new Error('Machine unavailable.')
    if (
      this.stream?.hostId === hostId &&
      this.stream.laneId === laneId &&
      !this.snapshot.lane?.error &&
      !this.snapshot.lane?.approvalError
    )
      return
    this.stream?.close()
    this.stream = new MobileLaneStream(
      hostId,
      laneId,
      this.now,
      this.changed,
      this.resources.approvals.inspect,
    )
    this.refresh()
  }
  clearLane = () => {
    this.stream?.close()
    this.stream = null
    this.refresh()
  }
  lane = (hostId: string, laneId: string) => {
    const owner = this.entries.get(hostId)?.host
    return laneActions({
      hostId,
      laneId,
      clientId: this.ports.session.clientId,
      label: () => this.label(hostId),
      connection: () =>
        this.entries.get(hostId)?.host === owner ? (owner?.connection() ?? undefined) : undefined,
      stream: () => this.stream,
      approvals: this.resources.approvals,
      now: this.now,
      sha256: (bytes) => this.ports.identity.sha256(bytes),
    })
  }
  createLane = async (hostId: string, input: RemoteLaneCreate) => {
    const c = this.connection(hostId),
      view = c?.snapshot()
    if (
      !c ||
      view?.state !== 'ready' ||
      !view.capabilities.includes('sessions.control') ||
      !view.capabilities.includes('sessions.read') ||
      !view.repositories.some((r) => r.id === input.repositoryId)
    )
      throw new Error('Lane creation unavailable.')
    const op: LaneOp = { ...input, type: 'lane.create', worktree: input.worktree ?? null }
    validateLaneCommand(op)
    const receipt = await c
      .send(op)
      .then((r) => settledReceipt(op, r, this.label(hostId)))
      .catch(createFailureText)
    if (typeof receipt === 'string') throw new Error(receipt)
    if (this.connection(hostId) !== c || receipt.status !== 'done' || !receipt.laneId)
      throw new Error('Lane creation not confirmed.')
    return receipt.laneId
  }
  dispose = () => {
    if (this.disposed) return
    this.disposed = true
    this.stream?.close()
    this.stream = null
    for (const { host } of this.entries.values()) host.dispose()
    this.entries.clear()
    this.features.clear()
    this.snapshot = {
      hosts: [],
      attention: [],
      lane: null,
      revision: this.snapshot.revision + 1,
      resourceRevision: 0,
    }
    for (const fn of this.listeners) fn()
    this.listeners.clear()
  }
}
export type MobileClient = Pick<
  AccountClient,
  | 'subscribe'
  | 'getSnapshot'
  | 'setMachines'
  | 'selectLane'
  | 'clearLane'
  | 'lane'
  | 'createLane'
  | 'resources'
  | 'dispose'
>
/** Instantiate per authenticated session; dispose before publishing the next account. */
export const createMobileClient = (ports: MobileClientPorts): MobileClient =>
  new AccountClient(ports)
