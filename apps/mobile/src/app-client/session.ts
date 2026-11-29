import { createMobileClient, type MobileClient } from '../data/mobile-client'
import type { NativeRuntime } from '../native/runtime'
import { MobileActionError } from '../ui/model'

/** A directory must be confirmed again after suspension. Never dial remembered endpoints. */
export function openSession(runtime: NativeRuntime) {
  let disposed = false,
    generation = 0,
    loading: Promise<void> | undefined
  const scope = runtime.scope(() => !disposed)
  let client: MobileClient | undefined, clientId: string | undefined
  let state = { client, clientId, message: 'Reading your machines…', refreshRevision: 0 }
  const listeners = new Set<() => void>()
  const publish = (message: string) => {
    state = { client, clientId, message, refreshRevision: state.refreshRevision + 1 }
    for (const fn of listeners) fn()
  }
  function reset() {
    generation++
    loading = undefined
    client?.setMachines([])
  }
  async function read(gen: number) {
    const attempt = runtime.scope(
      () => scope.current() && generation === gen && runtime.lifecycle.active(),
    )
    const checked = await attempt.ensureClient()
    if (!attempt.current()) return
    if (!checked.ok) throw new Error('Device registration unavailable.')
    if (clientId !== checked.clientId) {
      client?.dispose()
      clientId = checked.clientId
      const id = clientId
      const binding = runtime.scope(
        () =>
          scope.current() &&
          runtime.account.session()?.clientId === id &&
          runtime.lifecycle.active(),
      )
      client = createMobileClient(binding.clientPorts())
    }
    const result = await attempt.control.machines()
    if (!attempt.current()) return
    if (!result.ok || runtime.account.session()?.clientId !== clientId)
      throw new Error('Directory unavailable.')
    client!.setMachines(result.value.machines)
    publish('Verified connections directly to your Hosts.')
  }
  function refresh() {
    if (!scope.current() || !runtime.lifecycle.active())
      return Promise.reject(new MobileActionError('Machine directory unavailable offline.'))
    if (!loading) {
      const gen = generation
      loading = read(gen)
        .catch(() => {
          if (gen === generation && scope.current()) {
            client?.setMachines([])
            publish('Could not verify the machine directory. Refresh to try again.')
          }
          throw new MobileActionError('Machine directory unavailable.')
        })
        .finally(() => {
          if (gen === generation) loading = undefined
        })
    }
    return loading
  }
  const reconcile = () => {
    reset()
    if (!scope.current() || !runtime.lifecycle.active()) {
      publish('Offline. Machine access suspended.')
      return
    }
    void refresh().catch(() => {})
  }
  const off = runtime.lifecycle.subscribe(reconcile)
  const end = () => {
    if (disposed) return
    disposed = true
    generation++
    off()
    client?.dispose()
    client = undefined
    clientId = undefined
    publish('Signed out.')
    listeners.clear()
  }
  const stop = runtime.account.subscribe(() => {
    if (!scope.current()) end()
  })
  reconcile()
  return {
    snapshot: () => state,
    subscribe: (fn: () => void) => {
      listeners.add(fn)
      return () => {
        listeners.delete(fn)
      }
    },
    scope,
    refresh,
    active: () =>
      scope.current() &&
      runtime.lifecycle.active() &&
      !!clientId &&
      clientId === runtime.account.session()?.clientId,
    dispose: () => {
      stop()
      end()
    },
  }
}
export type Session = ReturnType<typeof openSession>
