import { createMobileClient, type MobileClient, type EnrolledMachine } from '../data/mobile-client'
import type { NativeRuntime } from '../native/runtime'
import { MobileActionError } from '../ui/model'
interface DirectoryState {
  client?: MobileClient
  clientId?: string
  message: string
  refreshRevision: number
  enrollmentRevision: number
}
/** A directory must be confirmed again after suspension. Never dial remembered endpoints. */
class LiveDirectory {
  private disposed = false
  private generation = 0
  private loading?: Promise<void>
  private client?: MobileClient
  private clientId?: string
  private enrollments = new Map<string, string>()
  private enrollmentRevision = 0
  private state: DirectoryState = {
    message: 'Reading your machines…',
    refreshRevision: 0,
    enrollmentRevision: 0,
  }
  private listeners = new Set<() => void>()
  readonly scope: ReturnType<NativeRuntime['scope']>
  private stops: (() => void)[]
  constructor(private runtime: NativeRuntime) {
    this.scope = runtime.scope(() => !this.disposed)
    this.stops = [
      runtime.lifecycle.subscribe(this.reconcile),
      runtime.account.subscribe(() => {
        if (!this.scope.current()) this.dispose()
      }),
    ]
    this.reconcile()
  }
  snapshot = () => this.state
  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => {
      this.listeners.delete(fn)
    }
  }
  active = () =>
    this.scope.current() &&
    this.runtime.lifecycle.active() &&
    !!this.clientId &&
    this.runtime.account.session()?.clientId === this.clientId
  private publish(message: string) {
    this.state = {
      client: this.client,
      clientId: this.clientId,
      message,
      refreshRevision: this.state.refreshRevision + 1,
      enrollmentRevision: this.enrollmentRevision,
    }
    for (const fn of this.listeners) fn()
  }
  private setDirectory(machines: readonly EnrolledMachine[]) {
    const next = new Map(
      machines.map((m) => [m.id, JSON.stringify([m.endpoint, m.keyFingerprint])]),
    )
    if ([...this.enrollments].some(([id, key]) => next.get(id) !== key)) this.enrollmentRevision++
    this.enrollments = next
    this.client!.setMachines(machines)
  }
  private async read(gen: number) {
    const r = this.runtime,
      attempt = r.scope(
        () => this.scope.current() && gen === this.generation && r.lifecycle.active(),
      )
    const checked = await attempt.ensureClient()
    if (!attempt.current()) return
    if (!checked.ok) throw Error('Device unavailable.')
    if (this.clientId !== checked.clientId) {
      this.client?.dispose()
      this.clientId = checked.clientId
      const id = this.clientId
      const binding = r.scope(() => this.active() && this.clientId === id)
      this.client = createMobileClient(binding.clientPorts())
    }
    const result = await attempt.control.machines()
    if (!attempt.current()) return
    if (!result.ok || !this.active()) throw Error('Directory unavailable.')
    this.setDirectory(result.value.machines)
    this.publish('Direct Host connections · Verified against enrolled machine keys.')
  }
  refresh = () => {
    if (!this.scope.current() || !this.runtime.lifecycle.active())
      return Promise.reject(new MobileActionError('Machine directory unavailable offline.'))
    if (!this.loading) {
      const gen = this.generation
      this.loading = this.read(gen)
        .catch(() => {
          if (gen === this.generation && this.scope.current()) {
            this.client?.setMachines([])
            this.publish('Could not verify the machine directory. Refresh to try again.')
          }
          throw new MobileActionError('Machine directory unavailable.')
        })
        .finally(() => {
          if (gen === this.generation) this.loading = undefined
        })
    }
    return this.loading
  }
  private reconcile = () => {
    this.generation++
    this.loading = undefined
    this.client?.setMachines([])
    if (!this.scope.current() || !this.runtime.lifecycle.active()) {
      this.publish('Offline. Machine access suspended.')
      return
    }
    void this.refresh().catch(() => {})
  }
  dispose = () => {
    if (this.disposed) return
    this.disposed = true
    this.generation++
    for (const off of this.stops.splice(0)) off()
    this.client?.dispose()
    this.client = undefined
    this.clientId = undefined
    this.publish('Signed out.')
    this.listeners.clear()
  }
}
export const openSession = (runtime: NativeRuntime) => new LiveDirectory(runtime)
export type Session = ReturnType<typeof openSession>
