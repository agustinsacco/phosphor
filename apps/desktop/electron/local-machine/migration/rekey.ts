import { remoteLaneKey, remoteLaneResourceKey } from '@phosphor/shared/remote-host'
import { remotePrKey } from '@phosphor/shared/host-protocol-github'
import { asRecord, strings, type ConfigRecord } from '../../prefs/migration-config'
import type { MigrationPlan } from './plan'

/** Old Desktop also kept remote lane marks, under this exact opaque tuple, not a path. */
export function isHostSessionKey(key: string): boolean {
  if (!key.startsWith('[')) return false
  try {
    const tuple: unknown = JSON.parse(key)
    return (
      Array.isArray(tuple) &&
      tuple.length === 4 &&
      tuple[0] === 'remote' &&
      tuple[2] === 'session' &&
      typeof tuple[1] === 'string' &&
      typeof tuple[3] === 'string' &&
      remoteLaneResourceKey(tuple[1], tuple[3]) === key
    )
  } catch {
    return false
  }
}

function lookup(table: Readonly<Record<string, string>>, key: unknown): string | undefined {
  return typeof key === 'string' && Object.hasOwn(table, key) ? table[key] : undefined
}

type Placements = Record<string, string>
const RECOVERED = 'recovered'
const updatedAt = (value: unknown) => {
  const at = asRecord(value).updatedAt
  return typeof at === 'number' ? at : 0
}
/** Newest first, then by key, so a plan is reproducible. */
const newestFirst = ([ka, a]: [string, unknown], [kb, b]: [string, unknown]) =>
  updatedAt(b) - updatedAt(a) || (ka < kb ? -1 : ka > kb ? 1 : 0)

/**
 * Every draft gets a place: its lane, This Mac's home (the last workspace's
 * home draft, or else the newest unmapped one) or the recovered list. None
 * is dropped.
 */
function draftsFor(
  saved: ConfigRecord,
  plan: MigrationPlan,
  folders: Readonly<Record<string, string>>,
  host: string,
  orphan: () => void,
) {
  const mapped: [string, unknown][] = []
  const unmapped: [string, unknown][] = []
  const placements: Placements = {}
  const records = asRecord(saved.drafts ?? {})
  const home = `home:host:${host}/machine`
  const lastRepo = lookup(folders, saved.lastWorkspacePath)
  const exact = `home:${String(saved.lastWorkspacePath)}`
  const homeSource = Object.hasOwn(records, exact)
    ? exact
    : Object.keys(records).find(
        (key) => key.startsWith('home:') && lastRepo && lookup(folders, key.slice(5)) === lastRepo,
      )
  const place = (source: string, target: string, value: unknown) => {
    mapped.push([target, value])
    placements[source] = target
  }
  for (const [key, value] of Object.entries(records)) {
    if (isHostSessionKey(key) || key.startsWith('home:host:')) {
      place(key, key, value)
      continue
    }
    const lane =
      (key.startsWith('session:') && lookup(plan.laneIds, key.slice(8))) || plan.archiveDrafts[key]
    const repo = key === homeSource ? lastRepo : undefined
    const target = lane ? remoteLaneResourceKey(host, lane) : repo ? home : undefined
    if (!target || Object.hasOwn(records, target)) {
      unmapped.push([key, value])
      continue
    }
    const record = asRecord(value)
    place(key, target, {
      ...record,
      key: target,
      ...(record.workspacePath !== undefined
        ? { workspacePath: lane ? remoteLaneKey(host, lane) : remotePrKey(host, repo as string) }
        : {}),
    })
  }
  unmapped.sort(newestFirst)
  const homeFree = !Object.hasOwn(records, home) && !mapped.some(([target]) => target === home)
  const newestHome = homeFree ? unmapped.find(([key]) => key.startsWith('home:')) : undefined
  if (newestHome) {
    const { workspacePath: _, ...record } = asRecord(newestHome[1])
    place(newestHome[0], home, { ...record, key: home })
  }
  const recovered = unmapped
    .filter((entry) => entry !== newestHome)
    .map(([key, value]) => {
      orphan()
      placements[key] = RECOVERED
      return value
    })
  return { drafts: Object.fromEntries(mapped), recovered, placements }
}

/** (Pre-commit) every source draft has exactly one place: a target draft or a recovered record. */
export function draftsAccounted(
  saved: ConfigRecord,
  result: Pick<ReturnType<typeof rekeyDevice>, 'fields' | 'placements'>,
): boolean {
  const sources = Object.keys(asRecord(saved.drafts ?? {}))
  const recovered = new Set(result.fields.recoveredDrafts.map((d) => asRecord(d).key))
  const targets = sources.map((key) => result.placements[key])
  const placed = targets.filter((t) => t && t !== RECOVERED)
  return (
    sources.every((key, i) =>
      targets[i] === RECOVERED
        ? recovered.has(key)
        : !!targets[i] && Object.hasOwn(result.fields.drafts, targets[i]),
    ) &&
    new Set(placed).size === placed.length &&
    recovered.size === result.fields.recoveredDrafts.length
  )
}

/** Device state comes exclusively from the backup. Do not turn a retry into a second translation. */
export function rekeyDevice(saved: ConfigRecord, plan: MigrationPlan, host: string) {
  const folders = { ...plan.folderAliases, ...plan.repositoryIds }
  let orphans = 0
  const orphan = () => {
    orphans++
  }
  const mapList = (
    value: unknown,
    table: Readonly<Record<string, string>>,
    key: (host: string, id: string) => string,
  ) => [
    ...new Set(
      strings(value).flatMap((path) => {
        if (path.startsWith('host:')) return [path]
        const id = lookup(table, path)
        if (id) return [key(host, id)]
        orphan()
        return []
      }),
    ),
  ]
  const laneId = lookup(plan.laneIds, saved.lastSessionPath)
  if (saved.lastSessionPath && !laneId) orphan()
  const repositoryId = lookup(folders, saved.lastWorkspacePath)
  if (saved.lastWorkspacePath && !repositoryId) orphan()
  const fields = {
    lastLocal: { ...(laneId ? { laneId } : {}), ...(repositoryId ? { repositoryId } : {}) },
    sessionOrder: mapList(saved.sessionOrder, plan.laneIds, remoteLaneKey),
    collapsedWorkspaces: mapList(saved.collapsedWorkspaces, folders, remotePrKey),
  }
  const drafts = draftsFor(saved, plan, folders, host, orphan)
  return {
    fields: { ...fields, drafts: drafts.drafts, recoveredDrafts: drafts.recovered },
    orphans,
    placements: drafts.placements,
  }
}
