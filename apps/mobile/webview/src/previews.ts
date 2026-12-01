import { base64ToBytes } from '@phosphor/shared/base64'

export const PREVIEW_UNAVAILABLE = 'This file has no preview in the phone app.'

const lane = (request: unknown): string | null =>
  typeof request === 'object' &&
  request !== null &&
  'sessionId' in request &&
  typeof request.sessionId === 'string'
    ? request.sessionId
    : null

const bytesValue = (value: unknown): value is { mime: string; bytes: string } =>
  typeof value === 'object' &&
  value !== null &&
  'mime' in value &&
  'bytes' in value &&
  typeof value.mime === 'string' &&
  /^(?:image|video|audio)\/[a-z0-9.+-]+$/.test(value.mime) &&
  typeof value.bytes === 'string'

/**
 * `hosts:filePreviewUrl` answers bytes over the bridge; the page owns the Blob URL. One URL per
 * lane, as the browser keeps: a newer preview revokes the one before, and `clear` revokes all.
 */
export function createPreviews(urls: Pick<typeof URL, 'createObjectURL' | 'revokeObjectURL'>) {
  const byLane = new Map<string, string>()
  return {
    adopt(request: unknown, value: unknown): string {
      const sessionId = lane(request)
      if (!sessionId || !bytesValue(value)) throw new Error(PREVIEW_UNAVAILABLE)
      const url = urls.createObjectURL(new Blob([base64ToBytes(value.bytes)], { type: value.mime }))
      const previous = byLane.get(sessionId)
      if (previous) urls.revokeObjectURL(previous)
      byLane.set(sessionId, url)
      return url
    },
    clear(): void {
      for (const url of byLane.values()) urls.revokeObjectURL(url)
      byLane.clear()
    },
  }
}
