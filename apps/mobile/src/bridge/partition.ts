import { sha256Hex } from '@phosphor/host-client/crypto'
import type { OwnerMarker } from './owner-marker'
import type { RealmLink, ShareSheetFence } from './realm-link'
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

interface PartitionState {
  open: boolean
  /** Each settle's run; a step from an older run changes nothing. */
  run: number
  /** A clear or a marker write is in flight: `retry` leaves it to finish. */
  busy: boolean
  /** The owner (or null, none) whose marker last admitted; undefined once closed. */
  proven: string | null | undefined
}

/** Closing, admitting, and the two durable steps that may admit: a wipe and a first owner. */
function partitionSteps(marker: OwnerMarker, slot: Slot, state: PartitionState) {
  /** Synchronous: from here no document, not even the current page's `ready`, is admitted. */
  function close() {
    state.open = false
    state.proven = undefined
    slot.link?.forget()
  }
  function admit(owner: string | null) {
    state.open = true
    state.proven = owner
    slot.link?.flush()
    slot.link?.release()
  }
  async function durably(work: () => Promise<void>) {
    state.busy = true
    try {
      await work()
    } finally {
      state.busy = false
    }
  }
  async function wipe(mine: number, tag: string) {
    const target = slot.endpoint
    if (!target?.clearStorage || !target.reload) return
    await durably(async () => {
      await target.clearStorage!()
      if (mine === state.run) await marker.write(tag)
    })
    if (mine !== state.run) return
    state.open = true
    target.reload()
  }
  async function adopt(mine: number, owner: string, tag: string) {
    try {
      await durably(() => marker.write(tag))
    } catch (error) {
      if (mine === state.run) close()
      throw error
    }
    if (mine === state.run) admit(owner)
  }
  return { close, admit, wipe, adopt }
}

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
  const state: PartitionState = { open: !hash, run: 0, busy: false, proven: undefined }
  const { close, admit, wipe, adopt } = partitionSteps(marker, slot, state)
  async function check(mine: number) {
    if (!hash || authority().phase === 'restoring') return
    const owner = authority().owner
    const want = owner ? await realmOwnerTag(owner, hash) : REALM_NO_OWNER
    if (mine !== state.run || authority().owner !== owner) return
    const have = marker.read()
    if (have === want) return admit(owner)
    if (owner && have === REALM_NO_OWNER) return adopt(mine, owner, want)
    close()
    await wipe(mine, want)
  }
  function settle() {
    // Until this owner's marker is proven, nothing more reaches the adopted document.
    if (hash && authority().owner !== state.proven) {
      state.open = false
      slot.link?.hold()
    }
    check(++state.run).catch(() => undefined)
  }
  return {
    admitting: () => state.open,
    /** `E++` after the link answered its calls at the epoch the realm still holds. */
    fence(shareSheet?: ShareSheetFence) {
      slot.link?.fence(shareSheet)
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
      if (!state.open && !state.busy) settle()
    },
  }
}
