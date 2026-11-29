import { isAbsolute } from 'node:path'
import { isLaneMarker } from '@phosphor/shared/host-protocol-lane-marks'
import { sessionFileName } from '@phosphor/shared/visible-lanes'
import type { MigrationPlan } from './plan'
import type { PlanFacts, PlanSessionFact } from './plan-facts'

/**
 * Source reconciliation before the commit point: each planned section is
 * recounted from the scanned facts, independently of the mappers in
 * `plan-sections.ts`, so a mapper that drops a lane, a pin, a rewind or an
 * archive refuses the plan instead of committing a smaller Mac. Pure.
 */

export type ReconcileSection =
  | 'folders'
  | 'lanes'
  | 'pins'
  | 'markers'
  | 'rewinds'
  | 'aliases'
  | 'archives'
  | 'accounts'
  | 'routines'
  /** Checked by the runner against the backed-up prefs (`rekey.ts` `draftsAccounted`). */
  | 'drafts'

/** Every session that moves: each one in a moving folder, rewind predecessors included, no routine's. */
function movingLanes(facts: PlanFacts): PlanSessionFact[] {
  const folders = new Set(facts.folders.map((f) => f.path))
  return facts.sessions.filter((s) => !s.routine && folders.has(s.rootPath))
}

const sameSet = (a: readonly string[], b: ReadonlySet<string>) =>
  new Set(a).size === b.size && a.every((v) => b.has(v))

function lanesMatch(plan: MigrationPlan, moving: readonly string[]): boolean {
  const items = new Set((plan.sections.lanes?.items ?? []).map((i) => i.sessionFile))
  return (
    sameSet(moving, items) &&
    moving.every((path) => !!plan.laneIds[path]) &&
    plan.expected.lanes === moving.length
  )
}

function marksMatch(facts: PlanFacts, plan: MigrationPlan, moving: ReadonlySet<string>) {
  const items = plan.sections.marks?.items ?? []
  const pins = facts.prefs.pinnedSessions.filter((path) => moving.has(path))
  const markers = Object.entries(facts.prefs.laneMarkers).filter(
    ([path, marker]) => moving.has(path) && isLaneMarker(marker),
  )
  const planned = new Map(items.map((i) => [i.sessionFile, i]))
  return {
    pins: sameSet(pins, new Set(items.filter((i) => i.pinned).map((i) => i.sessionFile))),
    markers:
      items.filter((i) => i.marker !== undefined).length === markers.length &&
      markers.every(([path, marker]) => planned.get(path)?.marker === marker),
  }
}

function rewindsMatch(facts: PlanFacts, plan: MigrationPlan, moving: ReadonlySet<string>) {
  const byName = new Map(facts.sessions.map((s) => [sessionFileName(s.path), s.path]))
  const rewound = plan.sections.marks?.rewound ?? {}
  return Object.entries(facts.prefs.rewoundSessions).every(([from, to]) => {
    const fromPath = byName.get(from)
    const toPath = byName.get(to)
    if (!fromPath || !toPath || !moving.has(fromPath) || !moving.has(toPath)) return true
    return rewound[fromPath] === toPath
  })
}

function aliasesMatch(facts: PlanFacts, plan: MigrationPlan): boolean {
  const migrating = new Set(facts.folders.map((f) => f.path))
  return Object.entries(facts.folderRealpaths).every(
    ([spelling, real]) =>
      spelling === real ||
      !migrating.has(real) ||
      (!!plan.folderAliases[spelling] && plan.folderAliases[spelling] === plan.repositoryIds[real]),
  )
}

/** The sections whose planned contents do not account for the scan; empty when all do. */
export function reconcilePlan(facts: PlanFacts, plan: MigrationPlan): ReconcileSection[] {
  const moving = movingLanes(facts).map((s) => s.path)
  const movingSet = new Set(moving)
  const folders = (plan.sections.folders?.items ?? []).map((i) => i.path)
  const marks = marksMatch(facts, plan, movingSet)
  const accounts = facts.prefs.claudeAccounts?.accounts.length ?? 0
  const checks: [ReconcileSection, boolean][] = [
    [
      'folders',
      folders.length === facts.folders.length &&
        facts.folders.every((f) => folders.includes(f.path) && !!plan.repositoryIds[f.path]) &&
        plan.expected.folders === facts.folders.length,
    ],
    ['lanes', lanesMatch(plan, moving)],
    ['pins', marks.pins],
    ['markers', marks.markers],
    ['rewinds', rewindsMatch(facts, plan, movingSet)],
    ['aliases', aliasesMatch(facts, plan)],
    [
      'archives',
      (plan.sections.archives?.manifests.length ?? 0) === facts.archives.length &&
        plan.expected.archives === facts.archives.length,
    ],
    [
      'accounts',
      (plan.sections.accounts?.accounts.length ?? 0) === accounts &&
        plan.expected.accounts === accounts,
    ],
    [
      'routines',
      !!plan.sections.routines === !!facts.routines &&
        plan.expected.routines === (facts.routines?.routines ?? 0) &&
        plan.expected.runs === (facts.routines?.runs ?? 0),
    ],
  ]
  return checks.flatMap(([section, ok]) => (ok ? [] : [section]))
}

/**
 * Path-keyed pins and markers on transcripts the plan does not move (a folder
 * no longer in the recents, a deleted file). Desktop's sidebar never shows
 * them either; the runner logs the counts so the move is accounted for.
 */
export function unplannedMarks(facts: PlanFacts, plan: MigrationPlan) {
  const accounted = new Set([
    ...Object.keys(plan.laneIds),
    ...facts.sessions.filter((s) => s.routine).map((s) => s.path),
  ])
  const outside = (path: string) => isAbsolute(path) && !accounted.has(path)
  return {
    pins: new Set(facts.prefs.pinnedSessions.filter(outside)).size,
    markers: Object.keys(facts.prefs.laneMarkers).filter(outside).length,
  }
}
