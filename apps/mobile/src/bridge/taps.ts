import type { createRemoteApi } from '@phosphor/remote-api'
import type { Authority } from './state'
import type { Slot } from './partition'

export type LinkTarget = { to: 'home' } | { hostId: string; laneId: string }

/**
 * Push and link taps (contract §3.6). A tap is bound to the owner it was issued for and kept,
 * at most one, superseding, until the current document is admitted and the directory has been
 * read; an owner change drops it.
 */
export function createTaps(
  slot: Slot,
  authority: () => Authority,
  hosts: () => Pick<
    ReturnType<typeof createRemoteApi>['hosts'],
    'present' | 'directoryReady'
  > | null,
) {
  let tap: { target: LinkTarget; owner: string } | undefined
  /** Delivers the kept tap if it can; returns whether it was delivered or is still kept. */
  function deliver(): boolean {
    const kept = tap
    if (!kept) return false
    const now = authority()
    if (kept.owner !== now.owner || now.phase !== 'ready') {
      tap = undefined
      return false
    }
    const link = slot.link
    const directory = hosts()
    if (!link?.document() || !directory?.directoryReady()) return true
    tap = undefined
    if ('to' in kept.target) link.send({ type: 'route', route: { to: 'home' } })
    else if (directory.present(kept.target.hostId)) link.enqueue('openLane', [kept.target])
    else return false
    return true
  }
  return {
    /** `owner` is the owner the tap was bound to when it was issued. */
    open(target: LinkTarget, owner: string): boolean {
      const now = authority()
      if (owner !== now.owner || now.phase !== 'ready') return false
      tap = { target, owner }
      return deliver()
    },
    deliver,
    drop: () => void (tap = undefined),
  }
}
