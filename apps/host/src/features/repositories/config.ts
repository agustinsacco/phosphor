import {
  mergeLegacyFolderChange,
  readOwnerFolders,
  withoutOwnerFolder,
  writeOwnerFolders,
} from '../../config/folders-file'
import { randomUUID } from 'node:crypto'
import { renameSync } from 'node:fs'
import { open, realpath, unlink } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { CONFIG_MAX_BYTES, loadHostConfig } from '../../config/load'
import {
  validateRepositoryIdentity,
  type HostStore,
  type RepositoryIdentity,
} from '../../lanes/store'
import type { HostResourceChange } from '@phosphor/shared/host-protocol'
import { FileFailure } from '../files'
import { withSettingsFileLock } from '@phosphor/session-runtime/pi/settings-file'

export interface RepositoryConfigSource {
  configPath: string
  uid: number | undefined
}
export interface RepositoryConfigOptions extends RepositoryConfigSource {
  local?: boolean
  store: HostStore
  resourceChanged?(change: HostResourceChange): void
  changed(roots: readonly string[]): void
}

export async function loadRepositoryConfig(options: RepositoryConfigSource) {
  const loaded = await loadHostConfig(options.configPath, options.uid)
  if (!loaded.ok || loaded.config.allowRepositoryChanges === false)
    throw new FileFailure('forbidden')
  return loaded
}

/**
 * `removed` is the real path of a folder being removed. It also leaves the owner folders file:
 * a Host that took the Desktop's folders lists them there, not in the config.
 */
export function publishRepositoryConfig(
  options: RepositoryConfigOptions,
  repositories: string[],
  allowed: () => boolean,
  identity?: RepositoryIdentity,
  removed?: string,
) {
  return withSettingsFileLock(options.configPath, () =>
    publishUnlocked(options, repositories, allowed, identity, removed),
  )
}

async function publishUnlocked(
  options: RepositoryConfigOptions,
  repositories: string[],
  allowed: () => boolean,
  identity?: RepositoryIdentity,
  removed?: string,
) {
  const loaded = await loadRepositoryConfig(options)
  const target = await realpath(loaded.path)
  const parent = await realpath(dirname(target))
  const bytes = JSON.stringify({ ...loaded.config, repositories }, null, 2) + '\n'
  if (Buffer.byteLength(bytes) > CONFIG_MAX_BYTES) throw new FileFailure('too-large')
  const temp = join(parent, `.config-${randomUUID()}.tmp`)
  try {
    const handle = await open(temp, 'wx', 0o600)
    try {
      await handle.writeFile(bytes)
      await handle.sync()
    } finally {
      await handle.close()
    }
    if (!allowed() || (await realpath(dirname(target))) !== parent)
      throw new FileFailure('forbidden')
    // No asynchronous seam between identity validation, commit and publication.
    if (identity) validateRepositoryIdentity(identity)
    const directory = dirname(loaded.path)
    const owner = readOwnerFolders(directory, options.uid)
    const file = owner && removed ? withoutOwnerFolder(owner, removed) : owner
    const { paths, snapshot } = mergeLegacyFolderChange(
      file,
      loaded.config.repositories,
      repositories,
      !!options.local,
    )
    renameSync(temp, target)
    const folders = snapshot ?? (file === owner ? null : file)
    if (folders) writeOwnerFolders(directory, options.uid, folders)
    const summaries = options.store.syncRepositories(paths, undefined, identity)
    options.changed(summaries.map((r) => r.path))
    options.resourceChanged?.({ kind: 'folders' })
    return summaries
  } finally {
    await unlink(temp).catch(() => {})
  }
}
