import type { OpsRunResult } from '@phosphor/shared/host-protocol-ops'

/** About 90 seconds: control approval, the service's poll, its first heartbeat, then the bind. */
const ATTEMPTS = 30
const RETRY_MS = 3000

/**
 * Signing in is the consent `phosphor setup` is on a headless Host: once this
 * sign-in approved the service's enrollment, Desktop runs `machine.reach` once
 * as the owner. The service answers `busy` until its new listener is bound, or
 * Desktop isn't connected yet, so those try again; any other answer is final.
 * A refusal never fails sign-in; Settings shows the machine as not reachable.
 */
export async function reachAfterSignIn(
  run: () => Promise<OpsRunResult>,
  wait: (ms: number) => Promise<void>,
  attempts = ATTEMPTS,
): Promise<OpsRunResult | undefined> {
  let last: OpsRunResult | undefined
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const answer = await run().catch(() => undefined)
    if (answer && !(answer.status === 'denied' && answer.code === 'busy')) return answer
    last = answer ?? last
    if (attempt < attempts) await wait(RETRY_MS)
  }
  return last
}
