import type { LocalMachineRefusal } from '@phosphor/shared/ipc'
import type { PlanRefusal } from './plan'
import type { PlanFacts } from './plan-facts'

/**
 * What a plan refusal names, for the in-app notice: the folder spellings,
 * the routine folders, the unread directories and files, or a count. Bounded,
 * so a huge inventory never bloats the status.
 */

export const REFUSAL_ITEMS_MAX = 20

const items = (list: readonly string[]) =>
  list.length ? { items: [...new Set(list)].slice(0, REFUSAL_ITEMS_MAX) } : {}

export function refusalDetail(facts: PlanFacts, code: PlanRefusal): LocalMachineRefusal {
  if (code === 'folder-spellings') return { code, ...items(facts.duplicateFolders) }
  if (code === 'routine-folder') {
    const folders = new Set(facts.folders.map((f) => f.path))
    return { code, ...items((facts.routines?.workspaces ?? []).filter((p) => !folders.has(p))) }
  }
  if (code.startsWith('incomplete-')) {
    const source = code.slice('incomplete-'.length) as keyof PlanFacts['incomplete']
    return { code, count: facts.incomplete[source] ?? 0, ...items(facts.unread ?? []) }
  }
  return { code }
}
