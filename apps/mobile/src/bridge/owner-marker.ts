import type { BrokerStorageFile } from './broker-storage'

/**
 * Whose page storage the WebView holds, on its own durable path (never write-behind
 * preferences): `read` is the tag on disk, `write` settles only once the tag is on disk.
 */
export interface OwnerMarker {
  /** The stored tag, or null when there is none or it can't be trusted. */
  read(): string | null
  /** Resolves once `tag` is durably stored; rejects when the write failed. */
  write(tag: string): Promise<void>
}

const TAG = /^(?:none|[0-9a-f]{64})$/

/**
 * The marker over its own file, read once at start. A failed write leaves the marker unknown
 * (null) for this launch, so the next settle clears page storage again before admitting.
 */
export function createOwnerMarker(file: BrokerStorageFile): OwnerMarker {
  let known: string | null
  try {
    const text = file.exists ? file.textSync().trim() : ''
    known = TAG.test(text) ? text : null
  } catch {
    known = null
  }
  return {
    read: () => known,
    async write(tag) {
      known = null
      await file.write(tag)
      known = tag
    },
  }
}

/** No durable file: every launch starts unknown, so page storage is cleared once per launch. */
export function memoryOwnerMarker(): OwnerMarker {
  let known: string | null = null
  return {
    read: () => known,
    async write(tag) {
      known = tag
    },
  }
}
