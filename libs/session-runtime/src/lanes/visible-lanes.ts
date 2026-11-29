import { constants } from 'node:fs'
import { open, readdir } from 'node:fs/promises'
import { isAbsolute, join, relative, sep } from 'node:path'
import { sessionDirNameForCwd } from '../pi/pi-paths'
export async function sessionCwd(path: string): Promise<string | null> {
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    if (!(await handle.stat()).isFile()) return null
    const buffer = Buffer.alloc(16_384)
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0)
    const header = JSON.parse(buffer.toString('utf8', 0, bytesRead).split('\n')[0]!) as {
      type?: string
      cwd?: string
    }
    return header.type === 'session' && header.cwd && isAbsolute(header.cwd) ? header.cwd : null
  } finally {
    await handle.close()
  }
}

/**
 * Header-based discovery survives checkout deletion, including pre-upgrade
 * losses. Lenient: a directory or transcript it cannot read is skipped.
 */
export function discoverRetainedWorkspaces(
  repoPath: string,
  root: string,
  removals: readonly string[] = [],
  signal?: AbortSignal,
): Promise<string[]> {
  return discover(repoPath, root, removals, { signal, strict: false })
}

/**
 * The same discovery for This Mac's move: an unreadable sessions root,
 * directory or transcript rejects instead of hiding a lane, so the move
 * refuses rather than leaving it behind. Missing paths and a file with no
 * session header are still not lanes.
 */
export function discoverRetainedWorkspacesStrict(
  repoPath: string,
  root: string,
  removals: readonly string[] = [],
): Promise<string[]> {
  return discover(repoPath, root, removals, { strict: true })
}

const missing = (error: unknown) => (error as NodeJS.ErrnoException)?.code === 'ENOENT'

async function discover(
  repoPath: string,
  root: string,
  removals: readonly string[],
  { signal, strict }: { signal?: AbortSignal; strict: boolean },
): Promise<string[]> {
  const found = new Set(removals)
  const fail = (error: unknown) => {
    if (strict && !missing(error)) throw error
  }
  let dirs: string[]
  try {
    dirs = (await readdir(root, { withFileTypes: true }))
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
  } catch (error) {
    fail(error)
    return [...found]
  }
  const prefix = sessionDirNameForCwd(repoPath).slice(0, -2)
  for (const dir of dirs.filter((name) => name.startsWith(prefix))) {
    signal?.throwIfAborted()
    let files: string[]
    try {
      files = (await readdir(join(root, dir), { withFileTypes: true }))
        .filter((f) => f.isFile())
        .map((f) => f.name)
    } catch (error) {
      fail(error)
      continue
    }
    for (const file of files.filter((name) => name.endsWith('.jsonl'))) {
      signal?.throwIfAborted()
      const cwd = await sessionCwd(join(root, dir, file)).catch((error: unknown) => {
        // A malformed header is not a lane; a concurrently deleted file is gone.
        if (!(error instanceof SyntaxError)) fail(error)
        return null
      })
      if (!cwd) continue
      const rel = relative(join(repoPath, '.phosphor', 'worktrees'), cwd)
      if (rel && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)) found.add(cwd)
    }
  }
  return [...found].filter((path) => path !== repoPath)
}
