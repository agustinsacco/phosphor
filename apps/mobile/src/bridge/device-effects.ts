import { externalUrl } from '@phosphor/remote-api'
import type { DeviceEffects } from '@phosphor/remote-api/ports'
import { MOBILE_BRIDGE_LIMITS } from '@phosphor/shared/mobile-bridge'

/** Native capabilities the effects need; `expo-device-effects.ts` binds the real ones. */
export interface DevicePorts {
  /** The system share sheet with a file. Absent: saving is unavailable on this build. */
  share?(
    file: { name: string; mime: string; bytes: Uint8Array },
    canPresent?: () => boolean,
  ): Promise<void>
  /** A native "Open in browser?" confirmation naming the host. */
  confirmOpen(url: string): Promise<boolean>
  openUrl(url: string): Promise<void>
}

export const SAVE_UNAVAILABLE = 'Saving files isn’t available in the phone app yet.'
/** Preview bytes cross as base64 in one bridge stream; leave room for the envelope. */
export const PREVIEW_BYTES = Math.floor((MOBILE_BRIDGE_LIMITS.streamBytes * 3) / 4) - 64 * 1024
export const PREVIEW_TOO_LARGE = 'Previews over 12 MB aren’t available in the phone app.'
const STASH_PREFIX = 'phosphor-preview:'

/** The PWA's rule (remote-api `externalUrl`), checked before the native confirmation. */
function httpsUrl(value: string): string {
  try {
    return externalUrl(value)
  } catch {
    throw new Error('Only HTTPS links can be opened.')
  }
}

export const NOT_OPENED = 'The phone app changed before the link was opened.'

/** The live document a link confirmation belongs to: its link, document and epoch. */
export interface EffectPin {
  link: object
  document: string
  epoch: number
}
const samePin = (a: EffectPin | null, b: EffectPin) =>
  a !== null && a.link === b.link && a.document === b.document && a.epoch === b.epoch

/**
 * The adapter's device effects in Hermes. Preview bytes wait in a stash keyed by an opaque
 * token until the broker sends them to the realm, which makes its own Blob URL. `live` is the
 * broker's admitted document, null when there is none: a link is asked about only for a live
 * document, and opened only if that same document, link and epoch are still live once confirmed
 * (no fence, disconnect, replacement or disposal in between).
 */
export function createDeviceEffects(ports: DevicePorts, live: () => EffectPin | null) {
  const stash = new Map<string, { bytes: Uint8Array; mime: string }>()
  let next = 0
  async function share(name: string, mime: string, bytes: Uint8Array, canPresent?: () => boolean) {
    if (!ports.share) throw new Error(SAVE_UNAVAILABLE)
    const file = { name, mime, bytes }
    await (canPresent ? ports.share(file, canPresent) : ports.share(file))
  }
  const effects: DeviceEffects = {
    // Absent without a share port: the adapter refuses a download before reading its bytes.
    ...(ports.share && {
      save: (name: string, bytes: Uint8Array) => share(name, 'application/octet-stream', bytes),
    }),
    async openExternal(value) {
      const url = httpsUrl(value)
      const pinned = live()
      if (!pinned) throw new Error(NOT_OPENED)
      if (!(await ports.confirmOpen(url))) return
      if (!samePin(live(), pinned)) throw new Error(NOT_OPENED)
      await ports.openUrl(url)
    },
    preview: {
      maxBytes: PREVIEW_BYTES,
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
