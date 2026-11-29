import type { DeviceEffects } from '@phosphor/remote-api/ports'
import { MOBILE_BRIDGE_LIMITS } from '@phosphor/shared/mobile-bridge'

/** Native capabilities the effects need; `expo-device-effects.ts` binds the real ones. */
export interface DevicePorts {
  /** The system share sheet with a file. Absent: saving is unavailable on this build. */
  share?(file: { name: string; mime: string; bytes: Uint8Array }): Promise<void>
  /** A native "Open in browser?" confirmation naming the host. */
  confirmOpen(url: string): Promise<boolean>
  openUrl(url: string): Promise<void>
}

export const SAVE_UNAVAILABLE = 'Saving files isn’t available in the phone app yet.'
/** Preview bytes cross as base64 in one bridge stream; leave room for the envelope. */
export const PREVIEW_BYTES = Math.floor((MOBILE_BRIDGE_LIMITS.streamBytes * 3) / 4) - 64 * 1024
export const PREVIEW_TOO_LARGE = 'Previews over 12 MB aren’t available in the phone app.'
const STASH_PREFIX = 'phosphor-preview:'

/** Only HTTPS without userinfo opens (the PWA's `externalUrl` rule), after a native confirm. */
function httpsUrl(value: string): string | null {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null
  } catch {
    return null
  }
}

export const NOT_OPENED = 'The phone app changed before the link was opened.'

/**
 * The adapter's device effects in Hermes. Preview bytes wait in a stash keyed by an opaque
 * token until the broker sends them to the realm, which makes its own Blob URL. `epoch` is the
 * broker's fence: a link confirmed after a fence (background, owner or document change) is not
 * opened.
 */
export function createDeviceEffects(ports: DevicePorts, epoch: () => number) {
  const stash = new Map<string, { bytes: Uint8Array; mime: string }>()
  let next = 0
  async function share(name: string, mime: string, bytes: Uint8Array) {
    if (!ports.share) throw new Error(SAVE_UNAVAILABLE)
    await ports.share({ name, mime, bytes })
  }
  const effects: DeviceEffects = {
    save: (name, bytes) => share(name, 'application/octet-stream', bytes),
    async openExternal(value) {
      const url = httpsUrl(value)
      if (!url) throw new Error('Only HTTPS links can be opened.')
      const pinned = epoch()
      if (!(await ports.confirmOpen(url))) return
      if (epoch() !== pinned) throw new Error(NOT_OPENED)
      await ports.openUrl(url)
    },
    preview: {
      create(bytes, mime) {
        if (bytes.byteLength > PREVIEW_BYTES) throw new Error(PREVIEW_TOO_LARGE)
        const token = `${STASH_PREFIX}${++next}`
        stash.set(token, { bytes, mime })
        return token
      },
      revoke: (token) => void stash.delete(token),
    },
  }
  return {
    effects,
    /** The realm's `save` effect carries the MIME its decoder validated. */
    share,
    /** The stashed preview for a result token, removed: each preview crosses once. */
    takePreview(token: unknown) {
      if (typeof token !== 'string' || !token.startsWith(STASH_PREFIX)) return undefined
      const entry = stash.get(token)
      stash.delete(token)
      return entry
    },
    clear: () => stash.clear(),
  }
}
export type BrokerDeviceEffects = ReturnType<typeof createDeviceEffects>
