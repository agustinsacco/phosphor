import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

/**
 * A cheap fingerprint of what a move plans from: Desktop's prefs, its
 * routines database, its archive, the sessions root, and per folder its
 * session directory and git worktree list. Stats and names only, plus the
 * prefs bytes; no transcript is read. A change anywhere plans again.
 */

export interface FingerprintInput {
  readonly userData: string
  readonly routinesFile: string
  readonly sessionsRoot: string
  /** The recents and sandboxes, as the prefs hold them. */
  readonly folders: readonly string[]
  readonly sessionDir: (folder: string) => string
  readonly desktopVersion: string
}

const stat = (path: string) => {
  const info = statSync(path, { throwIfNoEntry: false })
  return info ? `${info.mtimeMs}:${info.size}` : '-'
}

const names = (dir: string) => {
  try {
    return readdirSync(dir).sort().join('/')
  } catch {
    return '-'
  }
}

const bytes = (path: string) => {
  try {
    return createHash('sha256').update(readFileSync(path)).digest('hex')
  } catch {
    return '-'
  }
}

export function inputFingerprint(input: FingerprintInput): string {
  const routines = join(input.userData, input.routinesFile)
  const parts = [
    input.desktopVersion,
    bytes(join(input.userData, 'config.json')),
    stat(routines),
    stat(`${routines}-wal`),
    names(join(input.userData, 'lane-archive')),
    stat(input.sessionsRoot),
    ...[...new Set(input.folders)].sort().flatMap((folder) => {
      const dir = input.sessionDir(folder)
      return [folder, stat(dir), names(dir), stat(join(folder, '.git', 'worktrees'))]
    }),
  ]
  return createHash('sha256').update(parts.join('\0')).digest('hex')
}
