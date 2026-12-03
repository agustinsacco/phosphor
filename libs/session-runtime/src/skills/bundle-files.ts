import type { Dirent } from 'node:fs'
import { readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { isShareablePath, isSkippedSkillFolder } from '@phosphor/shared/host-protocol-skill-share'
import { SKILL_FILES_LIMIT, type SkillFileEntry } from '@phosphor/shared/skills'

/**
 * The files of the skill folder at `dir`, as Export and Share copy them: regular files only,
 * never symbolic links, dot folders, `node_modules` or provenance sidecars. Each folder lists
 * its files before its subfolders, so SKILL.md leads. Stops after `limit` files. A missing
 * folder lists nothing.
 */
export async function listSkillFiles(
  dir: string,
  limit = SKILL_FILES_LIMIT,
): Promise<SkillFileEntry[]> {
  const files: SkillFileEntry[] = []
  const walk = async (prefix: string): Promise<void> => {
    const entries = await readdir(join(dir, prefix), { withFileTypes: true }).catch(
      () => [] as Dirent[],
    )
    entries.sort((a, b) => a.name.localeCompare(b.name))
    const child = (name: string) => (prefix ? `${prefix}/${name}` : name)
    for (const entry of entries) {
      const path = child(entry.name)
      if (files.length >= limit || !entry.isFile() || !isShareablePath(path)) continue
      // A file removed since readdir is simply not listed.
      const info = await stat(join(dir, path)).catch(() => null)
      if (info) files.push({ path, size: info.size })
    }
    for (const entry of entries)
      if (files.length < limit && entry.isDirectory() && !isSkippedSkillFolder(entry.name))
        await walk(child(entry.name))
  }
  await walk('')
  return files
}
