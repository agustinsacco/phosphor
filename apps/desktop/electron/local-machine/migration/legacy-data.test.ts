import { describe, expect, it } from 'vitest'
import { DEFAULT_APP_PREFS } from '@phosphor/shared/models'
import { hasLegacyData, type LegacyDataPorts } from './legacy-data'

const none: LegacyDataPorts = {
  prefs: DEFAULT_APP_PREFS,
  claudeAccounts: 0,
  archives: () => false,
  routines: () => false,
  sandboxes: () => 0,
  artifacts: () => false,
}

describe('hasLegacyData', () => {
  it('finds nothing to move on a fresh Desktop', () => {
    expect(hasLegacyData(none)).toBe(false)
  })

  const prefs = (over: Partial<typeof DEFAULT_APP_PREFS>) => ({
    ...none,
    prefs: { ...DEFAULT_APP_PREFS, ...over },
  })
  const cases: [string, LegacyDataPorts][] = [
    ['recents', prefs({ recentWorkspaces: [{ path: '/r', name: 'r', lastOpenedAt: 1 }] })],
    ['pins', prefs({ pinnedSessions: ['/s.jsonl'] })],
    ['a last session', prefs({ lastSessionPath: '/s.jsonl' })],
    ['lane markers', prefs({ laneMarkers: { '/s.jsonl': '🔥' } })],
    ['rewinds', prefs({ rewoundSessions: { 'a.jsonl': 'b.jsonl' } })],
    ['seen markers', prefs({ seenSessions: { '/s.jsonl': 1 } })],
    ['Claude accounts', { ...none, claudeAccounts: 1 }],
    ['archived lanes', { ...none, archives: () => true }],
    ['a routines database', { ...none, routines: () => true }],
    ['sandboxes', { ...none, sandboxes: () => 1 }],
    ['artifacts', { ...none, artifacts: () => true }],
  ]
  it.each(cases)('counts %s as in-app data a migration would move', (_, ports) => {
    expect(hasLegacyData(ports)).toBe(true)
  })
})
