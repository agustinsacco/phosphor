/**
 * Brain Agent's stable binding: `<state>/brain/agent-lane.json`. It names the lane by an opaque
 * ref that never changes and records the transcript the lane continues. Neither a process
 * handle, the folder, a title nor an emoji identifies the lane; this file does, and only the
 * Host writes it. A file that cannot be read as a binding fails closed instead of minting a
 * second identity.
 */
import { randomUUID } from 'node:crypto'
import { closeSync, constants, fsyncSync, openSync, renameSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute } from 'node:path'
import { isUuid } from '@phosphor/shared/control-api'
import { syncDirectory } from '../../brain-handover/layout'

export interface BrainAgentBinding {
  /** Opaque and stable: what clients and the CLI name the lane by. */
  readonly ref: string
  /** The transcript the next turn continues; null before the lane's first turn. */
  readonly sessionFile: string | null
  /** The controller fence: only increases, across restarts, so an old reply never matches. */
  readonly fence: number
}

interface BindingFile extends BrainAgentBinding {
  readonly version: 1
}

export class BrainAgentBindingUnreadable extends Error {
  constructor() {
    super('Brain Agent’s lane binding cannot be read.')
  }
}

function parse(text: string): BrainAgentBinding {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    throw new BrainAgentBindingUnreadable()
  }
  const file = value as Partial<BindingFile> | null
  if (
    typeof file !== 'object' ||
    file === null ||
    file.version !== 1 ||
    typeof file.ref !== 'string' ||
    !isUuid(file.ref) ||
    !(
      file.sessionFile === null ||
      (typeof file.sessionFile === 'string' && isAbsolute(file.sessionFile))
    ) ||
    typeof file.fence !== 'number' ||
    !Number.isSafeInteger(file.fence) ||
    file.fence < 1
  )
    throw new BrainAgentBindingUnreadable()
  return { ref: file.ref, sessionFile: file.sessionFile, fence: file.fence }
}

function syncFile(path: string): void {
  const fd = openSync(path, constants.O_RDONLY)
  try {
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
}

/** The binding under an existing state root; creates it on first read and serializes writes. */
export function createBrainAgentBinding(path: string) {
  const directory = dirname(path)
  const temporary = `${path}.${process.pid}.tmp`
  let current: BrainAgentBinding | undefined
  let directoryPending = false
  let queue: Promise<unknown> = Promise.resolve()
  const serial = <T>(work: () => Promise<T>): Promise<T> => {
    const next = queue.then(work, work)
    queue = next.catch(() => undefined)
    return next
  }
  async function staged<T>(binding: BrainAgentBinding, commit: () => T): Promise<T> {
    try {
      await mkdir(directory, { recursive: true, mode: 0o700 })
      const file: BindingFile = { version: 1, ...binding }
      await writeFile(temporary, JSON.stringify(file) + '\n', { mode: 0o600 })
      syncFile(temporary)
      return commit()
    } finally {
      await rm(temporary, { force: true }).catch(() => {})
    }
  }
  function syncBindingDirectory(): void {
    syncDirectory(directory)
    // Also persist the Brain directory's entry, even if a previous mkdir left it visible.
    syncDirectory(dirname(directory))
    directoryPending = false
  }
  function replace(binding: BrainAgentBinding): BrainAgentBinding {
    renameSync(temporary, path)
    // Keep the visible ref/fence even if directory sync fails; a retry must not reuse a fence.
    current = binding
    directoryPending = true
    syncBindingDirectory()
    return binding
  }
  const save = (binding: BrainAgentBinding) => staged(binding, () => replace(binding))
  async function load(): Promise<BrainAgentBinding> {
    if (current) return current
    const text = await readFile(path, 'utf8').catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return null
      throw new BrainAgentBindingUnreadable()
    })
    if (text === null) return save({ ref: randomUUID(), sessionFile: null, fence: 1 })
    current = parse(text)
    return current
  }
  return {
    read: () =>
      serial(async () => {
        const binding = await load()
        if (directoryPending) syncBindingDirectory()
        return binding
      }),
    /** Durably records the transcript the lane continues; the ref stays. */
    bind: (sessionFile: string | null) =>
      serial(async () => {
        const binding = await load()
        if (binding.sessionFile !== sessionFile) return save({ ...binding, sessionFile })
        // A matching pointer may come from an older or interrupted writer, even after reopen.
        syncFile(path)
        syncBindingDirectory()
        return binding
      }),
    /** Advances only if admitted at commit, then publishes the persisted fence synchronously. */
    advance: (admit: () => boolean, publish: (fence: number) => void) =>
      serial(async () => {
        const binding = await load()
        const next = { ...binding, fence: binding.fence + 1 }
        return staged(next, () => {
          if (!admit()) return false
          // No yield between authorization, durable replacement, and controller publication.
          replace(next)
          publish(next.fence)
          return true
        })
      }),
  }
}

export type BrainAgentBindingFile = ReturnType<typeof createBrainAgentBinding>
