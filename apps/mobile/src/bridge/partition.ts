import { sha256Hex } from '@phosphor/host-client/crypto'
import type { PreferenceStorage } from '@phosphor/remote-api'
import type { RealmLink } from './realm-link'
import type { Authority } from './state'
import type { RealmEndpoint } from './wire'

/** Stored in broker storage, never sent to the realm: whose page storage the WebView holds. */
export const REALM_OWNER_KEY = 'phosphor.mobile.realm-owner.v1'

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
 * Contract §3.5: page storage (the realm's localStorage) belongs to one owner. The broker
 * clears it and loads a new document on sign-out, on an owner change, and when the first
 * owner of this launch is not the one whose tag the storage holds.
 */
export function createPartition(
  storage: PreferenceStorage | undefined,
  slot: Slot,
  hash: Hash | undefined,
  authority: () => Authority,
) {
  function remember(tag: string) {
    try {
      storage?.setItem(REALM_OWNER_KEY, tag)
    } catch {
      /* Memory-only storage: the next launch clears page storage again. */
    }
  }
  function revokeDocument(nextTag: string) {
    const target = slot.endpoint
    slot.link?.send({ type: 'authority-changed' })
    slot.link?.forget()
    remember(nextTag)
    if (!target) return
    Promise.resolve()
      .then(() => target.clearStorage?.())
      .catch(() => undefined)
      .then(() => target.reload?.())
      .catch(() => undefined)
  }
  async function adoptOwner(owner: string) {
    if (!hash) return
    const tag = await realmOwnerTag(owner, hash)
    if (authority().owner !== owner) return
    let stored: string
    try {
      stored = storage?.getItem(REALM_OWNER_KEY) ?? ''
    } catch {
      // Unreadable: treated as another owner's page storage.
      stored = 'unreadable'
    }
    if (stored && stored !== tag) revokeDocument(tag)
    else remember(tag)
  }
  const adopt = (owner: string | null) => {
    if (owner) adoptOwner(owner).catch(() => undefined)
  }
  return {
    /** `E++`: every in-flight call of the current document settles (STATE.md fencing). */
    fence() {
      slot.epoch++
      slot.link?.fence()
    },
    /** T4/T5: sign-out or another owner; then the next owner (if any) adopts the new document. */
    revoke(next: string | null) {
      revokeDocument('')
      adopt(next)
    },
    adopt,
  }
}
