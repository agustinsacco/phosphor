import type { HostResourceChangedEvent } from '@phosphor/shared/ipc'
import { parseBrainAccess, type BrainAccess } from '@phosphor/shared/brain-access'
import {
  createHostConnection,
  hostEndpoint,
  type HostConnectionSnapshot,
} from '@phosphor/host-client/connection'
import type { HashPort, IdentityCrypto } from '@phosphor/host-client/crypto'
import {
  machineStatus,
  formatKeyFingerprint,
  type MachineView,
  type GrantIssueResponse,
} from '@phosphor/shared/control-api'
import { HOST_LIMITS, type FrameSocket, type AttentionEvent } from '@phosphor/shared/host-protocol'
import type { HostsSnapshot } from '@phosphor/shared/ipc'
import type { RemoteControl } from './control-port'

type Connection = ReturnType<typeof createHostConnection>
/** The adapter re-reads the machine directory this often while the page runs. */
export const DIRECTORY_POLL_MS = 30_000
/** The IPC view of a connection: a controller is reduced to its label and whether it is us. */
function project(view: HostConnectionSnapshot, clientId: string | undefined) {
  return {
    ...view,
    lanes: view.lanes.map(({ control, ...lane }) => ({
      ...lane,
      control: {
        fence: control.fence,
        controller: control.controller
          ? {
              label: control.controller.label,
              connected: control.controller.connected,
              self: control.controller.clientId === clientId,
            }
          : null,
      },
    })),
  }
}
export interface HostPorts {
  control: Pick<RemoteControl, 'session' | 'generation' | 'grant' | 'machines'>
  socket: (url: string) => Promise<FrameSocket>
  identity: IdentityCrypto
  hash: HashPort
  /** Runtime-specific grant binding. Resolve only if admitted; reject otherwise. */
  checkGrant?: (value: GrantIssueResponse, machine: MachineView) => Promise<void>
  changed: () => void
  resourceChanged?: (event: HostResourceChangedEvent) => void
  routinesChanged: (hostId: string) => void
  attention: (hostId: string, event: AttentionEvent) => void
  now?: () => number
}
function saveBrainRights(
  choices: Map<string, readonly BrainAccess[]>,
  id: string,
  rights: readonly BrainAccess[],
) {
  if (rights.length) choices.set(id, rights)
  else choices.delete(id)
}

async function grantFingerprint(value: GrantIssueResponse, hash: HashPort) {
  // Bind grant metadata to the exact directory entry, including enrolled key fingerprint.
  const raw = Uint8Array.from(
    atob(value.host.publicKey.replace(/-/g, '+').replace(/_/g, '/')),
    (c) => c.charCodeAt(0),
  )
  return formatKeyFingerprint(await hash(raw))
}

function checkGrantTarget(
  value: GrantIssueResponse,
  machine: MachineView,
  fingerprint: string,
  now: number,
) {
  const remaining = Date.parse(value.expiresAt) - now
  if (
    value.host.id !== machine.id ||
    value.host.endpoint !== machine.endpoint ||
    fingerprint !== machine.keyFingerprint ||
    !(remaining > 0 && remaining <= 330_000)
  )
    throw new Error('grant-refused')
}

/** Duplicate ids make endpoint ownership ambiguous; such a directory is not admitted. */
function admissibleDirectory(machines: readonly MachineView[]) {
  return machines.length <= 32 && new Set(machines.map((m) => m.id)).size === machines.length
}

function refusedDirectory() {
  return {
    ok: false as const,
    error: {
      code: 'unavailable' as const,
      message: 'Invalid or oversized machine directory (maximum 32 Hosts).',
    },
  }
}

interface Entry {
  machine: MachineView
  connection?: Connection
  cached: HostConnectionSnapshot
  /** The view a suspension kept, shown until the next connection has answered. */
  resume?: HostConnectionSnapshot
}

const answering = (state: HostConnectionSnapshot['state']) =>
  state === 'connecting' || state === 'reconnecting'

/**
 * A Host's view: its connection's, except that after a suspension the last-known view (marked
 * reconnecting) stays until the new connection has answered, so its lanes never read as gone.
 */
function hostView(entry: Entry): HostConnectionSnapshot {
  const live = entry.connection?.snapshot()
  if (live && entry.resume && !answering(live.state)) entry.resume = undefined
  if (live && !entry.resume) return live
  return structuredClone(entry.resume ?? entry.cached)
}

/** Every socket closes; each Host keeps its last-known view, reconnecting. */
function keepLastKnown(entries: Map<string, Entry>) {
  for (const entry of entries.values()) {
    const last = hostView(entry)
    entry.connection?.close()
    entry.connection = undefined
    entry.cached = entry.resume = { ...last, state: 'reconnecting' }
  }
}

/** Every socket closes and every Host is forgotten: another owner, or none. */
function forgetHosts(entries: Map<string, Entry>, brainRights: Map<string, unknown>) {
  for (const entry of entries.values()) entry.connection?.close()
  entries.clear()
  brainRights.clear()
}

/** Directory, grants and connections belong to exactly one in-memory cookie generation. */
export function createBrowserHosts(ports: HostPorts) {
  const { identity, hash } = ports
  const now = ports.now ?? Date.now
  const entries = new Map<string, Entry>()
  const brainRights = new Map<string, readonly BrainAccess[]>()
  const grants = new Map<string, GrantIssueResponse>()
  const flights = new Map<string, { promise: Promise<GrantIssueResponse>; token: object }>()
  let generation = 0,
    sequence = 0,
    offset = 0,
    stopped = false
  let directoryReady = false,
    directoryAt = 0,
    suspended = false
  const changed = () =>
    queueMicrotask(() => {
      if (!stopped) ports.changed()
    })
  /** Voids every socket, grant and dial flight. A suspension keeps each Host's last view. */
  function clear(suspend = false) {
    generation++
    sequence++
    suspended = suspend
    if (suspend) keepLastKnown(entries)
    else forgetHosts(entries, brainRights)
    directoryReady = false
    grants.clear()
    flights.clear()
    changed()
  }
  function drop(hostId: string) {
    const entry = entries.get(hostId)
    entry?.connection?.close()
    if (entry) entry.connection = entry.resume = undefined
    forgetGrant(hostId)
  }
  function forgetGrant(hostId: string) {
    grants.delete(hostId)
    flights.delete(hostId)
  }
  async function grant(machine: MachineView): Promise<GrantIssueResponse> {
    const epoch = generation,
      owner = ports.control.generation()
    const cached = grants.get(machine.id)
    if (cached && Date.parse(cached.expiresAt) - HOST_LIMITS.renewBeforeSec * 1000 > now())
      return cached
    const flight = flights.get(machine.id)
    if (flight) return flight.promise
    const token = {}
    const promise = (async () => {
      const rights = brainRights.get(machine.id)
      const value = await (rights
        ? ports.control.grant(machine.id, rights)
        : ports.control.grant(machine.id))
      const fingerprint = await grantFingerprint(value, hash)
      const current = () =>
        !stopped &&
        epoch === generation &&
        owner === ports.control.generation() &&
        entries.get(machine.id)?.machine === machine &&
        flights.get(machine.id)?.token === token
      if (!current()) throw new Error('signed-out')
      checkGrantTarget(value, machine, fingerprint, now())
      if (ports.checkGrant) {
        await ports.checkGrant(value, { ...machine })
        // Owner/enrollment and expiry may have changed while the broker checked claims.
        if (!current()) throw new Error('signed-out')
        checkGrantTarget(value, machine, fingerprint, now())
      }
      grants.set(machine.id, value)
      return value
    })()
    flights.set(machine.id, { promise, token })
    void promise
      .finally(() => {
        if (flights.get(machine.id)?.token === token) flights.delete(machine.id)
      })
      .catch(() => {})
    return promise
  }
  function reconcile() {
    // Suspended: no dial, and no heartbeat read before the sleep marks a Host down.
    if (stopped || suspended || !ports.control.session()) return
    for (const [hostId, entry] of entries) {
      if (entry.connection && now() - directoryAt > 2 * DIRECTORY_POLL_MS) continue
      const up = machineStatus(entry.machine, now(), offset) === 'up'
      if (!up || !hostEndpoint(entry.machine.endpoint)) {
        if (entry.connection) entry.cached = entry.connection.snapshot()
        drop(hostId)
        entry.cached = { ...entry.cached, state: up ? 'no-address' : 'down' }
      } else if (!entry.connection) {
        const epoch = generation
        const active = () => !stopped && epoch === generation && entries.get(hostId) === entry
        entry.connection = createHostConnection({
          hostId,
          endpoint: entry.machine.endpoint,
          identity,
          socket: ports.socket,
          grant: () => grant(entry.machine),
          clearGrant: () => grants.delete(hostId),
          changed: () => {
            if (active()) changed()
          },
          onResourceChanged: (change) => active() && ports.resourceChanged?.({ hostId, ...change }),
          onRoutinesChanged: () => {
            if (active()) ports.routinesChanged(hostId)
          },
          onAttention: (event) => {
            if (active()) ports.attention(hostId, event)
          },
          now,
        })
      }
    }
    changed()
  }
  async function refresh() {
    const request = ++sequence,
      epoch = generation
    const result = await ports.control.machines()
    if (stopped || epoch !== generation || request !== sequence) return result
    if (!result.ok) {
      directoryReady = false
      return result
    }
    if (!admissibleDirectory(result.machines)) {
      directoryReady = false
      return refusedDirectory()
    }
    directoryReady = true
    suspended = false
    directoryAt = now()
    for (const id of entries.keys())
      if (!result.machines.some((m) => m.id === id)) {
        drop(id)
        entries.delete(id)
        brainRights.delete(id)
      }
    offset = Date.parse(result.serverTime) - now()
    for (const machine of result.machines) {
      const previous = entries.get(machine.id)
      if (
        previous &&
        (previous.machine.endpoint !== machine.endpoint ||
          previous.machine.keyFingerprint !== machine.keyFingerprint ||
          previous.machine.enrolledAt !== machine.enrolledAt)
      ) {
        drop(machine.id)
        entries.delete(machine.id)
        brainRights.delete(machine.id)
      }
      const entry = entries.get(machine.id)
      if (entry) {
        // Keep the identity object stable for in-flight grants while refreshing liveness metadata.
        entry.machine = Object.assign(entry.machine, machine)
      } else
        entries.set(machine.id, {
          machine: { ...machine },
          cached: {
            connectionToken: identity.randomUUID(),
            state: 'connecting',
            capabilities: [],
            repositories: [],
            lanes: [],
          },
        })
    }
    reconcile()
    return result
  }
  return {
    refresh,
    directoryReady: () => directoryReady,
    reconcile,
    clear: () => clear(),
    /**
     * The app went to the background (the phone broker, after its grace): `clear`, except that
     * each Host keeps its last-known view, reconnecting, until a fresh directory read and its
     * new connection's answer. The same owner's lanes stay listed and open lanes stay adopted.
     */
    suspend: () => clear(true),
    connection: (id: string) => entries.get(id)?.connection,
    grantFor(id: string): Promise<GrantIssueResponse> {
      const entry = entries.get(id)
      return entry ? grant(entry.machine) : Promise.reject(new Error('grant-refused'))
    },
    setBrainAccess(id: string, value: readonly BrainAccess[]) {
      const rights = parseBrainAccess(value)
      if (!rights || (rights.length && !entries.has(id))) throw new Error('grant-refused')
      const previous = brainRights.get(id) ?? []
      saveBrainRights(brainRights, id, rights)
      if (previous.some((right) => !rights.includes(right))) {
        drop(id)
        reconcile()
      } else forgetGrant(id)
    },
    /** Drops the cached and in-flight grant only; the open connection keeps its admission. */
    forgetGrant,
    present: (id: string) => entries.has(id),
    label: (id: string) => entries.get(id)?.machine.label ?? 'Host',
    /**
     * The page is visible or online again: every connection retries or probes now,
     * before the directory refresh, which is two more round trips on a weak link.
     */
    wake: () => entries.forEach((entry) => entry.connection?.wake()),
    async reconnect(id: string) {
      const epoch = generation
      const result = await refresh()
      if (epoch !== generation || !result.ok || !entries.has(id))
        throw new Error('Host unavailable.')
      drop(id)
      reconcile()
    },
    snapshot(): HostsSnapshot {
      const clientId = ports.control.session()?.clientId
      return Object.fromEntries([...entries].map(([id, e]) => [id, project(hostView(e), clientId)]))
    },
    dispose() {
      stopped = true
      clear()
    },
  }
}
export type BrowserHosts = ReturnType<typeof createBrowserHosts>
