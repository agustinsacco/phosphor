/**
 * The locked policy's one automatic relaunch: once the Phosphor service is
 * set up in standby during a locked launch, Desktop relaunches so the
 * pre-window gate moves This Mac. At most once per Desktop version and
 * reason, so a move that keeps failing shows Retry instead of looping.
 */

/** Claims stay bounded: older versions' claims drop first. */
export const AUTO_RELAUNCH_CLAIMS_MAX = 16

export interface AutoRelaunchStore {
  get(): readonly string[] | undefined
  set(claims: string[]): void
}

/** True, recording the claim, when `version`+`reason` has not relaunched before. */
export function claimAutoRelaunch(store: AutoRelaunchStore, version: string, reason: string) {
  const key = `${version}:${reason}`
  const claims = store.get() ?? []
  if (claims.includes(key)) return false
  store.set([...claims, key].slice(-AUTO_RELAUNCH_CLAIMS_MAX))
  return true
}
