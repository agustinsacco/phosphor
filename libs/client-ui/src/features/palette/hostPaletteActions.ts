import type { HostConnectionView, HostLaneView } from '@shared/ipc'
import { canAddHostFolder } from '@/features/machines/HostFolderBrowser'
import { openRemoteComposer } from '@/features/home/remoteComposer'
import { hostLaneUrgency, laneTime, type LaneUrgency } from '@/features/home/boardSections'
import { remoteLanePresentation, remoteLaneTitle } from '@/features/sessions/remoteLaneView'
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
 * A Host lane as a lane picker's row: its bare title, "machine · folder" as the hint,
 * and its urgency. Qualified identities keep same-named lanes on different Hosts distinct.
 */
export function hostLanePaletteRow(
  hostId: string,
  host: HostConnectionView,
  lane: HostLaneView,
  navigate: Navigation['navigate'],
): PaletteLane {
  const ready = host.state === 'ready'
  const folder = host.repositories.find((r) => r.id === lane.repositoryId)?.name
  return {
    action: {
      id: `lane-${hostId}-${lane.laneId}`,
      label: remoteLaneTitle(null, lane.title),
      hint: `${machineLabel(hostId)} · ${folder ?? 'Unavailable folder'}`,
      needsYou: remoteLanePresentation(lane, ready).needsYou,
      run: () => navigate({ to: 'lane', lane: { hostId, laneId: lane.laneId }, pane: 'chat' }),
    },
    urgency: hostLaneUrgency(lane, ready),
    updatedAt: laneTime(lane.updatedAt),
  }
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
