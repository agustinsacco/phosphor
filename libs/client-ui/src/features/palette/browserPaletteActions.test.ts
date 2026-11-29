import { expect, it, vi } from 'vitest'
import { mockRemoteHosts, MOCK_HOST_ID } from '@/dev/mockRemoteLanes'
import { fuzzyFilter } from '@/lib/fuzzy'
import type { HostLaneView, HostsSnapshot } from '@shared/ipc'
import { browserPaletteActions } from './browserPaletteActions'
import type { PaletteAction } from './paletteStore'

/** The browser palette is a lane picker: every lane on every Host, most urgent first. */

const OTHER = 'other-host'
function hosts(lanes: Partial<HostLaneView>[], otherReady = true): HostsSnapshot {
  const host = structuredClone(mockRemoteHosts[MOCK_HOST_ID]!)
  const base = host.lanes[0]!
  host.lanes = lanes.map((lane, i) => ({ ...base, laneId: `lane-${i}`, ...lane }))
  const other = structuredClone(mockRemoteHosts[MOCK_HOST_ID]!)
  other.state = otherReady ? 'ready' : 'reconnecting'
  other.lanes = [
    {
      ...base,
      laneId: 'other-ask',
      title: 'Asks on a waking Host',
      activity: 'needs-input',
      updatedAt: '2026-11-29T12:00:00.000Z',
    },
  ]
  return { [MOCK_HOST_ID]: host, [OTHER]: other }
}
const shown = (actions: PaletteAction[], query = ''): string[] =>
  fuzzyFilter(query, actions, (a) => `${a.label} ${a.hint ?? ''}`, 12).map((a) =>
    [a.label, a.hint].filter(Boolean).join(' | '),
  )

it('lists lanes first on an empty query: needs you, then working, then the newest', () => {
  const actions = browserPaletteActions(
    hosts(
      [
        { title: 'Old idle', activity: 'idle', updatedAt: '2026-11-01T00:00:00.000Z' },
        { title: 'Working', activity: 'working', updatedAt: '2026-11-02T00:00:00.000Z' },
        { title: 'New idle', activity: 'idle', updatedAt: '2026-11-28T00:00:00.000Z' },
        { title: 'Failed', activity: 'failed', updatedAt: '2026-11-03T00:00:00.000Z' },
        { title: 'Asks', activity: 'needs-input', updatedAt: '2026-11-04T00:00:00.000Z' },
      ],
      false,
    ),
    vi.fn(),
    vi.fn(),
  )
  const here = `${MOCK_HOST_ID} · Demo repository`
  expect(shown(actions).slice(0, 6)).toEqual([
    `Asks | ${here}`,
    `Failed | ${here}`,
    `Working | ${here}`,
    // A Host that is not ready reports nothing in flight: its ask is history.
    `Asks on a waking Host | ${OTHER} · Demo repository`,
    `New idle | ${here}`,
    `Old idle | ${here}`,
  ])
})

it('fills an empty query with lanes and finds any lane, page or folder by a query', () => {
  const lanes = Array.from({ length: 24 }, (_, i) => ({
    title: i === 20 ? 'Needle lane' : `Lane ${i}`,
    updatedAt: new Date(Date.UTC(2026, 10, 1 + i)).toISOString(),
  }))
  const navigate = vi.fn()
  const actions = browserPaletteActions(hosts(lanes), navigate, vi.fn())
  expect(shown(actions).every((row) => !row.startsWith('Go to'))).toBe(true)
  expect(shown(actions, 'Needle')).toEqual([`Needle lane | ${MOCK_HOST_ID} · Demo repository`])
  fuzzyFilter('Needle', actions, (a) => a.label, 1)[0]!.run()
  expect(navigate).toHaveBeenCalledWith({
    to: 'lane',
    lane: { hostId: MOCK_HOST_ID, laneId: 'lane-20' },
    pane: 'chat',
  })
  expect(shown(actions, 'Go to Settings')[0]).toBe('Go to Settings')
  expect(shown(actions, 'New lane on')).toContain(`New lane on ${MOCK_HOST_ID}/Demo repository`)
})
