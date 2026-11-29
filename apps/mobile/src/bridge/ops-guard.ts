export type OpsGuardVerdict = { ok: true } | { ok: false; code: string; message: string }
/** The broker asks before every realm `invoke`; a refusal never reaches R or a Host. */
export interface OpsGuard {
  admitInvoke(channel: string, args: unknown[]): OpsGuardVerdict
}

export const PHONE_UNAVAILABLE = 'This isn’t available in the phone app.'

export const EXPO_REALM_WRITE_OPS: ReadonlySet<string> = new Set()

/** Seam only: admits every channel, as a broker with no guard would. */
export function createOpsGuard(): OpsGuard {
  return { admitInvoke: () => ({ ok: true }) }
}
