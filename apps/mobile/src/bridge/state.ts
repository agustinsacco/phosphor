import type { NativeAccountState } from '../native/account'
import type { AccountPhase } from './channels'

/** STATE.md "Broker authority states". */
export type BrokerPhase =
  'unconfigured' | 'restoring' | 'signed-out' | 'signing-in' | 'registering' | 'ready'

export interface Authority {
  phase: BrokerPhase
  owner: string | null
  session: string | null
  client: string | null
  /** Foreground and connected (MobileLifecycle). */
  active: boolean
}

/** STATE.md "Transitions and effects", in the order the broker applies them. */
export type BrokerEffect =
  /** Release invokes held while the vault restored (T1). */
  | 'release-held'
  /** Bump the epoch and settle in-flight calls (dispatched: unknown, queued: not-sent). */
  | 'fence'
  /** Clear page storage, send `authority-changed` and load a new document (T4, T5). */
  | 'revoke-document'
  /** Dispose the trusted adapter and compose a fresh one for the next owner (T4, T5). */
  | 'reset-adapter'
  /** First owner on this install or document: compare the stored owner tag (T2). */
  | 'adopt-owner'
  /** Post `lifecycle`, which installs the new epoch in the realm (T6, T7). */
  | 'post-lifecycle'
  /** Wake connections, then read the directory before any dial (T7, sign-in). */
  | 'refresh'

export function phaseOf(state: NativeAccountState | null, client: string | null): BrokerPhase {
  if (!state) return 'unconfigured'
  switch (state.status) {
    case 'restoring':
      return 'restoring'
    case 'signed-out':
      return 'signed-out'
    case 'signing-in':
      return 'signing-in'
    case 'signed-in':
      return client ? 'ready' : 'registering'
  }
}

/** Contract §1.1: which rows each phase admits. Restoring holds every reply instead. */
export function admits(phase: BrokerPhase, needs: AccountPhase): boolean {
  if (needs === 'any') return phase !== 'unconfigured'
  if (needs === 'signed-in') return phase === 'registering' || phase === 'ready'
  return phase === 'ready'
}

/**
 * Pure transition table. An owner change (or sign-out) is the only document boundary; a new
 * session or client for the same owner fences calls and lets the adapter invalidate itself.
 * A first client registration (no client → client) is not fenced: nothing ran under it yet.
 */
export function transition(prev: Authority, next: Authority): BrokerEffect[] {
  const effects: BrokerEffect[] = []
  if (prev.phase === 'restoring' && next.phase !== 'restoring') effects.push('release-held')
  const ownerChanged = prev.owner !== next.owner
  if (ownerChanged && prev.owner !== null) {
    effects.push('fence', 'revoke-document', 'reset-adapter')
  } else if (ownerChanged) {
    effects.push('fence', 'adopt-owner')
  } else if (
    next.owner !== null &&
    (prev.session !== next.session || (prev.client !== null && prev.client !== next.client))
  ) {
    effects.push('fence')
  }
  if (prev.active !== next.active) {
    if (!effects.includes('fence')) effects.push('fence')
    effects.push('post-lifecycle')
  } else if (effects.includes('fence') && !effects.includes('revoke-document')) {
    effects.push('post-lifecycle')
  }
  const signedIn = (a: Authority) => a.phase === 'registering' || a.phase === 'ready'
  // Inactive never dials; the next foreground refreshes.
  if (next.active && signedIn(next) && (!signedIn(prev) || !prev.active || ownerChanged))
    effects.push('refresh')
  return effects
}
