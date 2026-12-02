import type { SkillFileEntry } from '@shared/skills'

export type SkillFileRow =
  | { kind: 'folder'; path: string; name: string; depth: number; files: number; size: number }
  | { kind: 'file'; path: string; name: string; depth: number; size: number }

/** The folders that hold `path`, outermost first: `a/b/c.md` is in `a` and `a/b`. */
function folders(path: string): string[] {
  const parts = path.split('/').slice(0, -1)
  return parts.map((_, index) => parts.slice(0, index + 1).join('/'))
}

const lastPart = (path: string): string => path.slice(path.lastIndexOf('/') + 1)

/**
 * A skill's file list as tree rows: each folder appears once, before its first file, with the
 * count and total size of everything under it. Keeps the listing's order, which already puts
 * a folder's files before its subfolders.
 */
export function skillFileRows(files: readonly SkillFileEntry[]): SkillFileRow[] {
  const totals = new Map<string, { files: number; size: number }>()
  for (const file of files)
    for (const folder of folders(file.path)) {
      const total = totals.get(folder) ?? { files: 0, size: 0 }
      totals.set(folder, { files: total.files + 1, size: total.size + file.size })
    }
  const rows: SkillFileRow[] = []
  const shown = new Set<string>()
  for (const file of files) {
    const outer = folders(file.path)
    for (const [depth, folder] of outer.entries()) {
      if (shown.has(folder)) continue
      shown.add(folder)
      rows.push({
        kind: 'folder',
        path: folder,
        name: lastPart(folder),
        depth,
        ...totals.get(folder)!,
      })
    }
    const name = lastPart(file.path)
    rows.push({ kind: 'file', path: file.path, name, depth: outer.length, size: file.size })
  }
  return rows
}

/**
 * The skill file a link points at, resolved against the file that holds the link. Null when
 * the link is absolute or climbs out of the skill folder.
 */
export function skillLinkPath(from: string, href: string): string | null {
  if (/^([/\\~]|[A-Za-z]:)/.test(href)) return null
  const parts = from.split('/').slice(0, -1)
  for (const part of href.split('/')) {
    if (part === '..') {
      if (parts.pop() === undefined) return null
    } else if (part && part !== '.') parts.push(part)
  }
  return parts.join('/')
}
