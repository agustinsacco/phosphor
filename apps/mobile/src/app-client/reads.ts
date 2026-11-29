import { recordedSubagents } from './subagents'
import { useEffect, useRef, useState } from 'react'
import type { MobileClient, MobileSnapshot } from '../data/mobile-client'
import type { ConfirmInfo } from '@phosphor/shared/ops'
import type { MachineModelList } from '@phosphor/shared/host-protocol-machine'
import type { Lane, LibraryItem, LibraryPage, Pane } from '../ui/model'

/** Tag both the pending call and displayed value. A new key never renders an old result. */
export function useRead<T>(key: string | null, read: (signal: AbortSignal) => Promise<T>) {
  const [result, set] = useState<{ key: string; value?: T; failed?: true }>()
  const fn = useRef(read)
  useEffect(() => {
    fn.current = read
  })
  useEffect(() => {
    const controller = new AbortController()
    if (key !== null)
      void fn.current(controller.signal).then(
        (value) => {
          if (!controller.signal.aborted) set({ key, value })
        },
        () => {
          if (!controller.signal.aborted) set({ key, failed: true })
        },
      )
    else set(undefined)
    return () => {
      controller.abort()
    }
  }, [key])
  return key === result?.key ? result : undefined
}
export function readKey(s: MobileSnapshot, revision: number) {
  return JSON.stringify([
    revision,
    s.resourceRevision,
    s.hosts.map((h) => [
      h.id,
      h.view?.connectionToken,
      h.view?.state,
      h.view?.capabilities,
      h.view?.ops,
    ]),
  ])
}
export interface HostCatalog {
  id: string
  models?: MachineModelList
  library: Record<LibraryPage, LibraryItem[]>
  unavailable: Set<LibraryPage>
  approvals: ConfirmInfo[]
}
async function loadCatalog(
  client: MobileClient,
  { id, view }: MobileSnapshot['hosts'][number],
): Promise<HostCatalog> {
  const catalog: HostCatalog = {
    id,
    library: { Skills: [], Routines: [], Artifacts: [] },
    unavailable: new Set(),
    approvals: [],
  }
  const r = client.resources,
    cap = view?.capabilities ?? []
  async function page(p: LibraryPage, available: boolean, read: () => Promise<LibraryItem[]>) {
    if (!available) return catalog.unavailable.add(p)
    try {
      catalog.library[p] = await read()
    } catch {
      catalog.unavailable.add(p)
    }
  }
  await Promise.all([
    cap.includes('skills.read') &&
      r.machines.models(id).then(
        (x) => {
          catalog.models = x
        },
        () => {},
      ),
    view?.ops &&
      r.approvals.list(id).then(
        (x) => {
          catalog.approvals = x
        },
        () => {},
      ),
    page('Skills', cap.includes('skills.read'), async () =>
      (await r.machines.skills(id)).skills.map((v) => ({
        id: JSON.stringify([id, 'skill', v.name]),
        machineId: id,
        title: v.name,
        detail: v.description,
      })),
    ),
    page('Routines', cap.includes('routines'), async () => {
      const x = await r.routines(id)
      if (x.error) throw Error()
      return x.routines.map((v) => ({
        id: JSON.stringify([id, 'routine', v.id]),
        machineId: id,
        title: v.name,
        detail: `${v.enabled ? 'Enabled' : 'Paused'} · ${v.instructions}`,
      }))
    }),
    page('Artifacts', cap.includes('artifacts.read'), async () =>
      (await r.artifacts(id)).map((v) => ({
        id: v.key,
        revision: v.revision,
        machineId: id,
        title: v.title,
        detail: `${v.type} · Version ${v.version}`,
        laneKey: v.sessionId,
        artifact: { id: v.key, title: v.title, versions: [] },
      })),
    ),
  ])
  return catalog
}
export const catalogs = (client: MobileClient, s: MobileSnapshot) =>
  Promise.all(
    s.hosts
      .filter((h) => h.view?.state === 'ready' && h.view.capabilities.includes('sessions.read'))
      .map((h) => loadCatalog(client, h)),
  )
export function approvalDetail(r: ConfirmInfo) {
  return [
    r.message,
    r.reason,
    `${r.origin.label} · ${r.op}`,
    ...r.items.map((i) => [i.hostId, i.op, ...i.labels, ...i.ids].filter(Boolean).join(' · ')),
  ]
    .filter(Boolean)
    .join('\n')
}
export async function laneRead(
  client: MobileClient,
  host: string,
  id: string,
  pane: Pane,
  item?: string,
): Promise<Partial<Lane>> {
  const a = client.lane(host, id)
  switch (pane) {
    case 'Subagents':
      return { subagents: await recordedSubagents(client, host, id) }
    case 'Changes': {
      const status = await a.changes(),
        changes = Object.keys(status).map((path) => ({ path, patch: '' }))
      const row = changes.find((v) => v.path === item)
      if (row) {
        const code = status[row.path] ?? ''
        const staged = !!code.trim() && ![' ', '?'].includes(code[0] ?? ' ')
        const working = code[1] !== ' '
        const parts = []
        if (staged) parts.push(await a.diff(row.path, true))
        if (working) parts.push(await a.diff(row.path, false))
        row.patch = parts.join('\n') || 'No diff returned by Host.'
      }
      return { changes }
    }
    case 'Files': {
      const files = (await a.files()).map((path) => ({ id: path, path }))
      if (!item || !files.some((v) => v.id === item)) return { files }
      const data = await a.file(item)
      if (data.tooLarge || data.binary)
        return {
          files,
          paneStatus: { Files: 'Binary or oversized file. Text preview unavailable.' },
        }
      return {
        files: files.map((v) =>
          v.id === item ? { ...v, text: data.content, revision: data.revision ?? undefined } : v,
        ),
      }
    }
    default:
      return {}
  }
}
