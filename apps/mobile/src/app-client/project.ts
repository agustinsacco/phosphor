import { remoteLaneKey } from '@phosphor/shared/remote-host'
import { supportedThinkingLevels } from '@phosphor/shared/thinking'
import { parseFleetWidget } from '@phosphor/shared/subagent-fleet'
import type { MobileSnapshot } from '../data/mobile-client'
import type { Lane, LaneCommand, MobileData, MobileNotice } from '../ui/model'
import type { HostCatalog } from './reads'
import { approvalDetail } from './reads'
import { transcriptRows } from './transcript'
type Host = MobileSnapshot['hosts'][number]
type Summary = NonNullable<Host['view']>['lanes'][number]
export const modelKey = (m: { provider: string; id: string }) => JSON.stringify([m.provider, m.id])
const objects = new WeakMap<object, string>()
let counter = 0
export function dialogKey(request: object) {
  let key = objects.get(request)
  if (!key) {
    key = String(++counter)
    objects.set(request, key)
  }
  return key
}
export const machineReviewKey = (h: string, token: string, id: string, digest: string) =>
  JSON.stringify([h, token, id, digest])
function laneRow(
  host: Host,
  l: Summary,
  s: MobileSnapshot,
  clientId: string,
  catalog: HostCatalog | undefined,
  canPick: boolean,
): Lane {
  const key = remoteLaneKey(host.id, l.laneId),
    cap = host.view!.capabilities
  const selected = s.lane?.hostId === host.id && s.lane.laneId === l.laneId ? s.lane : null,
    pi = selected?.projection
  const mine = l.control.controller?.clientId === clientId,
    control = cap.includes('sessions.control'),
    write = mine && control && !l.pause
  const live = l.activity !== 'stopped' && l.activity !== 'failed',
    streaming = !!pi?.state?.isStreaming || l.activity === 'working'
  const commands = laneCommands(host, l, write, live, streaming, mine, catalog)
  const model = pi?.state?.model ?? l.model,
    models = catalog?.models?.models ?? [],
    known = model && models.find((m) => modelKey(m) === modelKey(model))
  const widget = pi?.ui.find((r) => r.method === 'setWidget' && r.widgetKey === 'subagent-async')
  const fleet = widget?.method === 'setWidget' ? parseFleetWidget(widget.widgetLines) : null
  const reviews = laneReviews(selected, write)
  return {
    key,
    machineId: host.id,
    folderId: l.repositoryId,
    title: l.title || 'Untitled lane',
    subtitle: l.activity,
    updatedAt: Date.parse(l.updatedAt),
    state:
      l.activity === 'needs-input' || l.read < l.attention
        ? 'attention'
        : l.activity === 'working'
          ? 'working'
          : 'recent',
    access: mine
      ? 'You control this lane'
      : l.control.controller
        ? `Controlled by ${l.control.controller.label}`
        : 'No controller',
    commands,
    canSend: write && live && !!pi,
    canAttach: write && canPick && cap.includes('workspaces.write'),
    streaming,
    messages: transcriptRows(pi ?? null),
    reviews,
    changes: [],
    subagents: fleet?.runs.map((r) => ({
      id: r.id,
      title: r.label,
      status: r.state,
      detail: r.currentTool,
    })),
    model: {
      value: model ? modelKey(model) : undefined,
      options: models.map((m) => ({ id: modelKey(m), name: `${m.provider} · ${m.name}` })),
    },
    thinking: {
      value: pi?.state?.thinkingLevel,
      options: known ? supportedThinkingLevels(known).map((id) => ({ id, name: id })) : [],
    },
    artifacts: catalog?.library.Artifacts.filter((a) => a.laneKey === key).flatMap((a) =>
      a.artifact ? [a.artifact] : [],
    ),
    paneStatus: {
      Chat:
        selected?.error ??
        selected?.approvalError ??
        (selected?.messagesUnavailable
          ? 'Earlier history unavailable.'
          : !pi
            ? 'Waiting for lane snapshot…'
            : undefined),
    },
  }
}
export function project(
  s: MobileSnapshot,
  clientId: string,
  catalogs: HostCatalog[] | undefined,
  picker: boolean,
): MobileData {
  const machines = s.hosts.map((h) => {
    const read = h.view?.state === 'ready' && h.view.capabilities.includes('sessions.read'),
      control = !!read && !!h.view?.capabilities.includes('sessions.control')
    return {
      id: h.id,
      name: h.label,
      online: !!read,
      status: h.view?.lastError ?? h.view?.state ?? 'Offline',
      canCreate: control,
      canAttach: control && picker && h.view!.capabilities.includes('workspaces.write'),
      folders: read ? h.view!.repositories : [],
    }
  })
  const lanes = s.hosts.flatMap((h) =>
    machines.some((m) => m.id === h.id && m.online)
      ? h.view!.lanes.map((l) =>
          laneRow(
            h,
            l,
            s,
            clientId,
            catalogs?.find((c) => c.id === h.id),
            picker,
          ),
        )
      : [],
  )
  const notices = projectNotices(s, catalogs)
  const library = {
    Skills: catalogs?.flatMap((c) => c.library.Skills.map((v) => ({ ...v }))) ?? [],
    Routines: catalogs?.flatMap((c) => c.library.Routines) ?? [],
    Artifacts:
      catalogs?.flatMap((c) =>
        c.library.Artifacts.map((v) => ({ ...v, artifact: v.artifact && { ...v.artifact } })),
      ) ?? [],
  }
  return {
    machines,
    lanes,
    notices,
    library,
    libraryStatus: Object.fromEntries(
      (['Skills', 'Routines', 'Artifacts'] as const).map((p) => [
        p,
        !catalogs
          ? 'Waiting for verified Host resources…'
          : catalogs.some((c) => c.unavailable.has(p))
            ? 'Unavailable on one or more machines.'
            : undefined,
      ]),
    ),
  }
}

function laneCommands(
  host: Host,
  l: Summary,
  write: boolean,
  live: boolean,
  streaming: boolean,
  mine: boolean,
  catalog?: HostCatalog,
) {
  const cap = host.view!.capabilities,
    control = cap.includes('sessions.control')
  const commands: LaneCommand['type'][] = []
  if (control && !l.pause) commands.push(mine ? 'releaseControl' : 'takeControl')
  if (write && live) {
    commands.push('review')
    if (streaming) commands.push('steer', 'followUp', 'stop')
    if (catalog?.models?.models.length) commands.push('model', 'thinking')
  }
  if (write && cap.includes('workspaces.write')) commands.push('saveFile')
  if (cap.includes('terminal')) commands.push('openTerminal')
  if (write && cap.includes('terminal')) commands.push('terminalInput')
  return commands
}

function projectNotices(s: MobileSnapshot, catalogs: HostCatalog[] | undefined) {
  const notices: MobileNotice[] = s.attention.map((e) => {
    const laneKey = remoteLaneKey(e.hostId, e.laneId)
    const row = s.hosts
      .find((h) => h.id === e.hostId)
      ?.view?.lanes.find((l) => l.laneId === e.laneId)
    return {
      id: JSON.stringify([e.hostId, e.id]),
      laneKey,
      title: e.title ?? e.kind,
      detail: `${e.kind} · ${e.at}`,
      unread: !!row && e.attention > row.read,
    }
  })
  for (const c of catalogs ?? []) {
    const host = s.hosts.find((h) => h.id === c.id)
    if (!host?.view) continue
    for (const r of c.approvals) {
      if (r.expiresAt <= Date.now()) continue
      const id = machineReviewKey(c.id, host.view.connectionToken, r.confirmId, r.digest),
        review = {
          id,
          title: r.title,
          detail: approvalDetail(r),
          canDecide:
            host.view.capabilities.includes('sessions.control') &&
            !r.items.some((i) => i.confirmId),
        }
      notices.push({
        id,
        title: `${host.label} · ${r.title}`,
        detail: review.detail,
        unread: true,
        machineReview: review,
      })
    }
  }
  return notices
}

function laneReviews(selected: MobileSnapshot['lane'], write: boolean) {
  return selected?.approvals.flatMap(({ request, review }) =>
    request.method === 'confirm'
      ? [
          {
            id: dialogKey(request),
            title: request.title,
            detail: review ? approvalDetail(review) : request.message,
            canDecide: write && !review?.items.some((i) => i.confirmId),
          },
        ]
      : [],
  )
}
