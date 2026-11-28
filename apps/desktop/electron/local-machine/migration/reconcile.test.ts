import { describe, expect, it } from 'vitest'
import { planFacts, session } from './__fixtures__/plan-facts'
import { buildPlan, type MigrationPlan } from './plan'
import { reconcilePlan, unplannedMarks } from './reconcile'

type Mutable<T> = { -readonly [K in keyof T]: T[K] }

/** A plan whose `section` lost or changed what `edit` says, as a mapper bug would. */
function broken(edit: (plan: Mutable<MigrationPlan>) => void): MigrationPlan {
  const plan = structuredClone(buildPlan(planFacts())) as Mutable<MigrationPlan>
  edit(plan)
  return plan
}

describe('reconcilePlan', () => {
  it('a plan built from the scan accounts for every source', () => {
    const facts = planFacts()
    expect(reconcilePlan(facts, buildPlan(facts))).toEqual([])
    expect(buildPlan(facts).refusals).toEqual([])
  })

  const lanes = (p: MigrationPlan) => p.sections.lanes!.items
  const marks = (p: MigrationPlan) => p.sections.marks!
  const cases: [string, (plan: Mutable<MigrationPlan>) => void][] = [
    ['folders', (p) => void (p.sections.folders!.items as unknown[]).pop()],
    ['lanes', (p) => void (lanes(p) as unknown[]).pop()],
    // The rewound predecessor the sidebar folds is a lane too.
    [
      'lanes',
      (p) => {
        const predecessor = session(5).path
        const items = lanes(p).filter((i) => i.sessionFile !== predecessor)
        ;(p.sections.lanes as { items: unknown }).items = items
        delete (p.laneIds as Record<string, string>)[predecessor]
      },
    ],
    ['pins', (p) => ((marks(p).items as unknown[]).length = 0)],
    [
      'markers',
      (p) => {
        ;(marks(p) as { items: unknown }).items = marks(p).items.map(({ marker: _, ...i }) => i)
      },
    ],
    ['rewinds', (p) => ((marks(p) as { rewound: unknown }).rewound = {})],
    ['aliases', (p) => (p.folderAliases = {})],
    ['archives', (p) => ((p.sections.archives as { manifests: unknown }).manifests = [])],
    ['accounts', (p) => (p.expected = { ...p.expected, accounts: 3 })],
    ['routines', (p) => (p.expected = { ...p.expected, runs: 1 })],
  ]
  it.each(cases)('names %s when the plan lost part of it', (section, edit) => {
    expect(reconcilePlan(planFacts(), broken(edit))).toContain(section)
  })
})

describe('unplannedMarks', () => {
  it('counts pins and markers on transcripts outside every moving folder, never a Host key', () => {
    const facts = planFacts()
    const elsewhere = '/fixture/.pi/agent/sessions/--elsewhere--/x.jsonl'
    const hostKey = JSON.stringify(['remote', 'h', 'session', 'l'])
    const prefs = {
      ...facts.prefs,
      pinnedSessions: [...facts.prefs.pinnedSessions, elsewhere, hostKey],
      laneMarkers: { ...facts.prefs.laneMarkers, [elsewhere]: '🔥' },
    }
    expect(unplannedMarks({ ...facts, prefs }, buildPlan(facts))).toEqual({ pins: 1, markers: 1 })
    expect(unplannedMarks(facts, buildPlan(facts))).toEqual({ pins: 0, markers: 0 })
  })
})
