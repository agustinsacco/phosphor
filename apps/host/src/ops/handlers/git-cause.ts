import { errnoIs } from '@phosphor/session-runtime/fs-safety'
import { gitTracking } from '@phosphor/session-runtime/git/git-tracking'
import { OpRefusal } from '@phosphor/session-runtime/ops/builtins'

const NOT_A_CHECKOUT = 'This lane’s folder is not a Git checkout, so Git operations do not apply.'

const stderrOf = (error: unknown): string => {
  const stderr = (error as { stderr?: unknown } | null)?.stderr
  return typeof stderr === 'string' ? stderr : ''
}

/**
 * A Git failure's safe cause, or null when it has none we can name. Matches
 * Git's own sentences but never repeats them: they can carry remote URLs or
 * hook output.
 */
export function gitCause(error: unknown): OpRefusal | null {
  const stderr = stderrOf(error)
  if (/^fatal: not a git repository/m.test(stderr))
    return new OpRefusal('bad-request', NOT_A_CHECKOUT)
  if (errnoIs(error, 'ENOENT') && !stderr)
    return new OpRefusal(
      'unavailable',
      'Git is not installed on this machine, or not on the service’s PATH.',
    )
  const timed = error as { killed?: unknown; code?: unknown; name?: unknown } | null
  if (timed?.killed === true || timed?.code === 'ETIMEDOUT' || timed?.name === 'AbortError')
    return new OpRefusal('unavailable', 'Git took too long. Retry, or narrow the request.')
  if (
    /^fatal: (bad revision|ambiguous argument|invalid object name|Needed a single revision)/m.test(
      stderr,
    ) ||
    /unknown revision/.test(stderr)
  )
    return new OpRefusal(
      'bad-request',
      'Git does not know that revision. Use HEAD or a commit SHA.',
    )
  return null
}

/**
 * After a Git read failed without a cause (the Host's file feature keeps Git's
 * output private), ask Git whether the folder is a checkout at all.
 */
export async function checkoutRefusal(cwd: string, error: unknown): Promise<never> {
  const cause = gitCause(error)
  if (cause) throw cause
  if ((await gitTracking(cwd)) === false) throw new OpRefusal('bad-request', NOT_A_CHECKOUT)
  throw error
}
