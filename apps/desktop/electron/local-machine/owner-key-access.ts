import { join } from 'node:path'
import { app } from 'electron'
import { cipher, excludeFromBackup } from '../account'
import { loadOwnerKey, type OwnerKeyResult } from '../daemon/owner-key'

/** One owner-key load for setup, migration and socket reconnects. A refusal is sticky until the
 * user retries. Only a record an older build sealed asks the OS; that prompt is shared, never
 * replaced by a second one. */
export function createOwnerKeyAccess(load: () => Promise<OwnerKeyResult>) {
  let request: Promise<OwnerKeyResult> | undefined
  let status: 'checking' | 'unavailable' | undefined
  let opened = false
  const listeners = new Set<() => void>()
  function set(next: typeof status) {
    status = next
    for (const listener of listeners) listener()
  }
  function get() {
    if (!request) {
      request = Promise.resolve()
        .then(load)
        .catch((): OwnerKeyResult => ({
          ok: false,
          reason: 'Protected storage could not be opened.',
        }))
        .then((result) => {
          opened ||= result.ok
          set(result.ok ? undefined : 'unavailable')
          return result
        })
      set('checking')
    }
    return request
  }
  return {
    get,
    status: () => status,
    /** The key opened this run. Any keychain prompt is behind us, so reading the account token
     * (an older build may have sealed it too) asks nothing more. */
    opened: () => opened,
    onChange: (listener: () => void) => listeners.add(listener),
    retry() {
      if (status === 'unavailable') request = undefined
      return get()
    },
  }
}

export const ownerKeyAccess = createOwnerKeyAccess(() =>
  loadOwnerKey({
    dir: join(app.getPath('userData'), 'daemon'),
    cipher: cipher(),
    excludeFromBackup,
  }),
)
