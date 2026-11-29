import type { HostsSnapshot } from '@shared/ipc'
import type { Navigation } from '@/navigation/Navigation'
import type { Page } from '@/navigation/location'
import { compareLaneUrgency } from '@/features/home/boardSections'
import { hostFolderPaletteActions, hostLanePaletteRow } from './hostPaletteActions'
import type { PaletteAction } from './paletteStore'

/**
 * The browser palette is a lane picker: every lane on every Host, most urgent first, so
 * an empty query shows the lanes to look at; a query also reaches pages and New lane.
 * Pages use real navigation, never Desktop modal or workspace setters.
 */
export function browserPaletteActions(
  hosts: HostsSnapshot,
  navigate: Navigation['navigate'],
  addFolder: (hostId: string) => void,
  machine?: string,
): PaletteAction[] {
  const pages: [string, Page][] = [
    ['Machines', 'machines'],
    ['Skills', 'skills'],
    ['Routines', 'routines'],
    ['Artifacts', 'artifacts'],
    ['Settings', 'settings'],
  ]
  const hostEntries = Object.entries(hosts)
  const lanes = hostEntries
    .flatMap(([hostId, host]) =>
      host.lanes.map((lane) => hostLanePaletteRow(hostId, host, lane, navigate)),
    )
    .sort(compareLaneUrgency)
    .map((row) => row.action)
  return [
    ...lanes,
    { id: 'home', label: 'Go to Home', run: () => navigate({ to: 'lanes' }) },
    ...pages.map(([label, page]) => ({
      id: `page-${page}`,
      label: `Go to ${label}`,
      run: () =>
        navigate({ to: 'page', page, ...(page !== 'machines' && machine ? { machine } : {}) }),
    })),
    ...hostEntries.flatMap(([hostId, host]) =>
      hostFolderPaletteActions(hostId, host, addFolder, navigate),
    ),
  ]
}
