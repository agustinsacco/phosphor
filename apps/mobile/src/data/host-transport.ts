import { createHostConnection, hostEndpoint } from '@phosphor/host-client/connection'
import { openHostSocket } from '@phosphor/host-client/socket'
import type { GrantIssueRequest, GrantIssueResponse } from '@phosphor/shared/control-api'
import type { FrameSocket } from '@phosphor/shared/host-protocol'
import {
  boundGrant,
  type MobileIdentity,
  type MobileMachine,
  type MobileSession,
} from './host-grant'

export type { MobileIdentity, MobileMachine, MobileSession } from './host-grant'
export { webCryptoIdentity } from './host-grant'

type Connection = ReturnType<typeof createHostConnection>
export type MobileConnection = Connection
export interface MobileLifecycle {
  /** Foreground AND network available. Unknown availability should start inactive. */
  active(): boolean
  subscribe(changed: () => void): () => void
}
export interface MobileHostPorts {
  machine: MobileMachine
  session: MobileSession
  identity: MobileIdentity
  lifecycle: MobileLifecycle
  socket?: (url: string) => Promise<FrameSocket>
  /** Fresh, memory-only grant for this session. The transport retains no grant cache. */
  issueGrant(request: GrantIssueRequest, deadlineAt?: number): Promise<GrantIssueResponse>
  onResourceChanged?: Parameters<typeof createHostConnection>[0]['onResourceChanged']
  onRoutinesChanged?: () => void
  changed(): void
  now?: () => number
}

/** Invalid numeric hosts can match the wire endpoint grammar but throw in URL (or its polyfill). */
export function privateEndpoint(value: unknown): boolean {
  try {
    return hostEndpoint(value)
  } catch {
    return false
  }
}

/** One directory entry and authenticated session. Dispose on sign-out or enrollment change. */
export function createMobileHost(ports: MobileHostPorts) {
  const machine = { ...ports.machine },
    session = { ...ports.session }
  let connection: Connection | null = null
  let disposed = false
  let notifying = false
  function changed() {
    if (notifying || disposed) return
    notifying = true
    queueMicrotask(() => {
      notifying = false
      if (!disposed) ports.changed()
    })
  }
  function close() {
    const previous = connection
    connection = null
    // Settles unconfirmed commands as unknown; no pending writes or cursor cross a suspension.
    previous?.close()
  }
  function reconcile() {
    if (disposed) return
    if (!ports.lifecycle.active()) {
      if (connection) {
        close()
        changed()
      }
      return
    }
    if (connection) return
    connection = createHostConnection({
      hostId: machine.id,
      endpoint: machine.endpoint,
      endpointAllowed: privateEndpoint,
      identity: ports.identity,
      socket: ports.socket ?? openHostSocket,
      grant: async (deadlineAt) =>
        boundGrant(
          await ports.issueGrant({ hostId: machine.id, clientId: session.clientId }, deadlineAt),
          machine,
          session,
          ports.identity,
          ports.now ?? Date.now,
        ),
      clearGrant: () => {}, // issueGrant is called afresh on every attempt, including 4401.
      changed,
      now: ports.now,
      onResourceChanged: ports.onResourceChanged,
      onRoutinesChanged: ports.onRoutinesChanged,
    })
  }
  const unsubscribe = ports.lifecycle.subscribe(reconcile)
  reconcile()
  return {
    connection: (): MobileConnection | null => connection,
    dispose() {
      if (disposed) return
      disposed = true
      unsubscribe()
      close()
    },
  }
}
