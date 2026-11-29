import type { MobileLifecycle } from '../data/host-transport'

/**
 * `createMobileHost`'s lifecycle from two native signals: React Native's
 * AppState and the network state (`expo-network`). Active means foreground AND
 * connected. Network starts unknown, which counts as inactive, so nothing dials
 * before the first answer. iOS and Android suspend sockets in the background,
 * so leaving `active` closes the session instead of letting it rot.
 */
export interface Signal<T> {
  current(): T
  subscribe(changed: (value: T) => void): () => void
}

export function createNativeLifecycle(ports: {
  appState: Signal<string>
  connected: Signal<boolean | null>
}): MobileLifecycle & { dispose(): void } {
  const listeners = new Set<() => void>()
  let last = false
  const compute = () => ports.appState.current() === 'active' && ports.connected.current() === true
  function changed() {
    const next = compute()
    if (next === last) return
    last = next
    for (const listener of [...listeners]) listener()
  }
  last = compute()
  const stops = [ports.appState.subscribe(changed), ports.connected.subscribe(changed)]
  return {
    active: () => last,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    dispose() {
      for (const stop of stops.splice(0)) stop()
      listeners.clear()
    },
  }
}
