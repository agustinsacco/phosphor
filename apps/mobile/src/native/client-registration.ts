import type { ControlClient, ControlFailureCode } from './control-client'

/**
 * This install's Control client. Registered once per sign-in through the
 * existing `POST /api/v1/clients` (Control records it as `kind: desktop`; a
 * phone-specific kind is a Control decision, README). The id is kept with the
 * session in secure storage and re-registered only when Control says it is
 * revoked or unknown, so a phone does not litter the account's device list.
 */
export interface ClientIdentityPorts {
  control: Pick<ControlClient, 'clients' | 'registerClient'>
  current(): string | null
  save(clientId: string | null): Promise<void>
  label: string
}

/** Rows `GET /api/v1/clients` returns at most (docs/control-plane.md). */
export const CLIENT_LIST_PAGE = 100

export type EnsuredClient = { ok: true; clientId: string } | { ok: false; code: ControlFailureCode }

export async function ensureClient(ports: ClientIdentityPorts): Promise<EnsuredClient> {
  const stored = ports.current()
  if (stored) {
    const listed = await ports.control.clients()
    if (!listed.ok) {
      // Offline: keep the id. A revoked one fails its next grant and comes back here.
      return listed.code === 'offline' ? { ok: true, clientId: stored } : listed
    }
    const { clients } = listed.value
    const row = clients.find((client) => client.id === stored)
    if (row && row.revokedAt === null) return { ok: true, clientId: stored }
    // The list stops at 100 rows, active first: a full page cannot prove absence.
    if (!row && clients.length >= CLIENT_LIST_PAGE) return { ok: true, clientId: stored }
    await ports.save(null)
  }
  const registered = await ports.control.registerClient(ports.label)
  if (!registered.ok) return registered
  await ports.save(registered.value.client.id)
  return { ok: true, clientId: registered.value.client.id }
}
