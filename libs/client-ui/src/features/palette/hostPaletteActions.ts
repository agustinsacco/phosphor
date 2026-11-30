import type { HostConnectionView } from '@shared/ipc'
import { canAddHostFolder } from '@/features/machines/HostFolderBrowser'
import { openRemoteComposer } from '@/features/home/remoteComposer'
import {
  hostLaneNeedsYou,
  hostLaneUrgency,
  laneTime,
  type LaneUrgency,
} from '@/features/home/boardSections'
import { remoteLaneTitle } from '@/features/sessions/remoteLaneView'
import { machineLabel, openRemoteLane } from '@/stores/remoteLanes'
import type { Navigation } from '@/navigation/Navigation'
import type { PaletteAction } from './paletteStore'

/** A palette lane row with what ranks it (`compareLaneUrgency`). */
export interface PaletteLane {
  action: PaletteAction
  urgency: LaneUrgency
  updatedAt: number
}

/**
 * A Host's lanes as a lane picker's rows: each bare title, "machine · folder" as the
 * hint, and its urgency. Qualified identities keep same-named lanes on different Hosts
 * distinct. The machine and folder names resolve once per Host.
 */
export function hostLanePaletteRows(
  hostId: string,
  host: HostConnectionView,
  navigate: Navigation['navigate'],
): PaletteLane[] {
  const ready = host.state === 'ready'
  const machine = machineLabel(hostId)
  const folders = new Map(host.repositories.map((r) => [r.id, r.name]))
  return host.lanes.map((lane) => ({
    action: {
      id: `lane-${hostId}-${lane.laneId}`,
      label: remoteLaneTitle(null, lane.title),
      hint: `${machine} · ${folders.get(lane.repositoryId) ?? 'Unavailable folder'}`,
      needsYou: hostLaneNeedsYou(lane),
      run: () => navigate({ to: 'lane', lane: { hostId, laneId: lane.laneId }, pane: 'chat' }),
    },
    urgency: hostLaneUrgency(lane, ready),
    updatedAt: laneTime(lane.updatedAt),
  }))
}

/** Desktop's actions on one Host: its lanes as "Open lane:" rows, then its folders. */
export function hostPaletteActions(
  hostId: string,
  host: HostConnectionView,
  addFolder: (hostId: string) => void,
): PaletteAction[] {
  const lanes = host.lanes.map((lane) => ({
    id: `lane-${hostId}-${lane.laneId}`,
    label: `Open lane: ${remoteLaneTitle(null, lane.title)}`,
    run: () => void openRemoteLane(hostId, lane.laneId),
  }))
  return [...lanes, ...hostFolderPaletteActions(hostId, host, addFolder)]
}

/** New lane in each of a Host's folders, then Add folder when this device may add one. */
export function hostFolderPaletteActions(
  hostId: string,
  host: HostConnectionView,
  addFolder: (hostId: string) => void,
  navigate?: Navigation['navigate'],
): PaletteAction[] {
  const machine = machineLabel(hostId)
  const repositories = host.repositories.map((repository) => ({
    id: `new-lane-${hostId}-${repository.id}`,
    label: navigate
      ? `New lane on ${machine}/${repository.name}`
      : `New lane in ${repository.name}`,
    hint: navigate ? undefined : machine,
    run: () => {
      openRemoteComposer(hostId, repository.id)
      navigate?.({ to: 'new', machine: hostId })
    },
  }))
  const add = {
    id: `add-host-folder-${hostId}`,
    label: `Add folder on ${machine}…`,
    run: () => addFolder(hostId),
  }
  return [...repositories, ...(canAddHostFolder(host) ? [add] : [])]
}
