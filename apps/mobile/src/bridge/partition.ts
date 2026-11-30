import { sha256Hex } from '@phosphor/host-client/crypto'
import type { OwnerMarker } from './owner-marker'
import type { RealmLink } from './realm-link'
import type { Authority } from './state'
import type { RealmEndpoint } from './wire'

/** The owner marker's tag of page storage that was cleared and has had no owner since. */
export const REALM_NO_OWNER = 'none'

/** The broker's current document and epoch, shared by the authority loop and the link. */
export interface Slot {
  link: RealmLink | null
  endpoint: RealmEndpoint | null
  epoch: number
}
type Hash = (bytes: Uint8Array) => Promise<Uint8Array>

export const realmOwnerTag = (owner: string, hash: Hash) =>
  sha256Hex(new TextEncoder().encode(`phosphor.mobile.owner.v1\0${owner}`), (bytes) => hash(bytes))

/**
 * Contract §3.5: page storage (the realm's localStorage) belongs to one owner, recorded by the
 * owner marker on its own durable path. Admission is closed until the marker proves the
 * WebView's storage is this owner's or clean. Any other tag, an absent one included, clears page
 * storage first. A new tag is admitted only once its write landed: a first owner over clean
 * storage holds everything bound for the adopted document until then, and a failed clear or
 * write keeps admission closed (retried on the next settle).
 */
export function createPartition(
  marker: OwnerMarker,
  slot: Slot,
  hash: Hash | undefined,
  authority: () => Authority,
) {
  // Without a configuration there is no account, so no owner's storage can exist.
  let open = !hash
  let run = 0
  /** A clear or a marker write is in flight: `retry` leaves it to finish. */
  let busy = false
  /** The owner (or null, none) whose marker last admitted; undefined once closed. */
  let proven: string | null | undefined
  /** Synchronous: from here no document, not even the current page's `ready`, is admitted. */
  function close() {
    open = false
    proven = undefined
    slot.link?.forget()
  }
  function admit(owner: string | null) {
    open = true
    proven = owner
    slot.link?.flush()
    slot.link?.release()
  }
  async function wipe(mine: number, tag: string) {
    const target = slot.endpoint
    if (!target?.clearStorage || !target.reload) return
    busy = true
    try {
      await target.clearStorage()
      if (mine === run) await marker.write(tag)
    } finally {
      busy = false
    }
    if (mine !== run) return
    open = true
    target.reload()
  }
  async function adopt(mine: number, owner: string, tag: string) {
    busy = true
    try {
      await marker.write(tag)
    } catch (error) {
      if (mine === run) close()
      throw error
    } finally {
      busy = false
    }
    if (mine === run) admit(owner)
  }
  async function check(mine: number) {
    if (!hash || authority().phase === 'restoring') return
    const owner = authority().owner
    const want = owner ? await realmOwnerTag(owner, hash) : REALM_NO_OWNER
    if (mine !== run || authority().owner !== owner) return
    const have = marker.read()
    if (have === want) return admit(owner)
    if (owner && have === REALM_NO_OWNER) return adopt(mine, owner, want)
    close()
    await wipe(mine, want)
  }
  function settle() {
    // Until this owner's marker is proven, nothing more reaches the adopted document.
    if (hash && authority().owner !== proven) {
      open = false
      slot.link?.hold()
    }
    check(++run).catch(() => undefined)
  }
  return {
    admitting: () => open,
    /** `E++` after the link answered its calls at the epoch the realm still holds. */
    fence() {
      slot.link?.fence()
      slot.epoch++
    },
    /** T4/T5: sign-out or another owner. Revoked now; the next tag is settled after. */
    revoke() {
      slot.link?.send({ type: 'authority-changed' })
      close()
      settle()
    },
    /** The restore settled, an owner arrived, or a realm connected: prove the storage's owner. */
    settle,
    /** A closed partition tries again (a failed clear or write, or no realm when it settled). */
    retry() {
      if (!open && !busy) settle()
    },
  }
}
