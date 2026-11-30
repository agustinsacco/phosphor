import type { PreferenceStorage } from '@phosphor/remote-api'

/** The native file behind broker storage; `expo-file-system`'s `File` in the app. */
export interface BrokerStorageFile {
  readonly exists: boolean
  textSync(): string
  write(text: string): Promise<void>
}

/** Contract §3.5: the stored JSON record is capped at 256 KiB (counted in UTF-16 units). */
export const BROKER_STORAGE_CHARS = 256 * 1024
export const BROKER_STORAGE_FULL = 'Phone app storage is full.'

function readRecord(file: BrokerStorageFile): Map<string, string> {
  try {
    const text = file.exists ? file.textSync() : ''
    const saved: unknown = text && text.length <= BROKER_STORAGE_CHARS ? JSON.parse(text) : null
    if (typeof saved !== 'object' || saved === null || Array.isArray(saved)) return new Map()
    return new Map(
      Object.entries(saved).filter(
        (entry): entry is [string, string] => typeof entry[1] === 'string',
      ),
    )
  } catch {
    return new Map()
  }
}

/**
 * The broker's synchronous `PreferenceStorage` (R/preferences and the page-storage owner tag),
 * read once at start and written behind: one file write in flight, later changes coalesced
 * into the next. A failed write keeps memory for this launch; the next change writes again.
 */
export function createBrokerStorage(file: BrokerStorageFile) {
  const data = readRecord(file)
  let writing: Promise<void> | null = null
  let dirty = false
  const serialize = (next: Map<string, string>) => JSON.stringify(Object.fromEntries(next))
  async function drain() {
    while (dirty) {
      dirty = false
      await file.write(serialize(data)).catch(() => undefined)
    }
    writing = null
  }
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem(key: string, value: string) {
      const next = new Map(data).set(key, value)
      if (serialize(next).length > BROKER_STORAGE_CHARS) throw new Error(BROKER_STORAGE_FULL)
      data.set(key, value)
      dirty = true
      writing ??= drain()
    },
    /** Settles once nothing is waiting to be written. */
    flushed: () => writing ?? Promise.resolve(),
  } satisfies PreferenceStorage & Record<string, unknown>
}
