import { sha256Hex } from '@phosphor/host-client/crypto'
import type { PreferenceStorage } from '@phosphor/remote-api'
import type { RealmLink } from './realm-link'
import type { Authority } from './state'
import type { RealmEndpoint } from './wire'

/** Stored in broker storage, never sent to the realm: whose page storage the WebView holds. */
export const REALM_OWNER_KEY = 'phosphor.mobile.realm-owner.v1'
/** The tag of page storage that was cleared and has had no owner since. */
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

/** The stored tag, read once per launch; a write that fails still holds for this launch. */
function ownerTagStore(storage: PreferenceStorage | undefined) {
  let known: string | null | undefined
  return {
    read(): string | null {
      if (known !== undefined) return known
      try {
        known = storage?.getItem(REALM_OWNER_KEY) ?? null
      } catch {
        known = null
      }
      return known
    },
    commit(tag: string) {
      known = tag
      try {
        storage?.setItem(REALM_OWNER_KEY, tag)
      } catch {
        /* Memory-only for this launch: the next one clears page storage again. */
      }
    },
  }
}

/**
 * Contract §3.5: page storage (the realm's localStorage) belongs to one owner. Admission is
 * closed until the stored tag proves the WebView's storage is this owner's or clean. Any other
 * tag, an absent one included, clears page storage first; the new tag is committed only after
 * the clear succeeded, and a failed clear keeps admission closed (retried on the next settle).
 */
export function createPartition(
  storage: PreferenceStorage | undefined,
  slot: Slot,
  hash: Hash | undefined,
  authority: () => Authority,
) {
  // Without a configuration there is no account, so no owner's storage can exist.
  let open = !hash
  let run = 0
  let wiping = false
  const tags = ownerTagStore(storage)
  /** Synchronous: from here no document, not even the current page's `ready`, is admitted. */
  function close() {
    open = false
    slot.link?.forget()
  }
  async function wipe(mine: number, tag: string) {
    const target = slot.endpoint
    if (!target?.clearStorage || !target.reload) return
    wiping = true
    try {
      await target.clearStorage()
    } finally {
      wiping = false
    }
    if (mine !== run) return
    tags.commit(tag)
    open = true
    target.reload()
  }
  async function check(mine: number) {
    if (!hash || authority().phase === 'restoring') return
    const owner = authority().owner
    const want = owner ? await realmOwnerTag(owner, hash) : REALM_NO_OWNER
    if (mine !== run || authority().owner !== owner) return
    const have = tags.read()
    if (have === want || (owner && have === REALM_NO_OWNER)) {
      if (have !== want) tags.commit(want)
      open = true
      slot.link?.release()
      return
    }
    close()
    await wipe(mine, want)
  }
  function settle() {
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
    /** A closed partition tries again (a failed clear, or no realm when it settled). */
    retry() {
      if (!open && !wiping) settle()
    },
  }
}
