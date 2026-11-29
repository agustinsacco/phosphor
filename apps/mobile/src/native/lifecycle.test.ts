import { describe, expect, it, vi } from 'vitest'
import { createNativeLifecycle, type Signal } from './lifecycle'

function signal<T>(initial: T) {
  let value = initial
  const listeners = new Set<(v: T) => void>()
  const s: Signal<T> & { set(v: T): void } = {
    current: () => value,
    subscribe(changed) {
      listeners.add(changed)
      return () => listeners.delete(changed)
    },
    set(v) {
      value = v
      for (const l of listeners) l(v)
    },
  }
  return s
}

describe('createNativeLifecycle', () => {
  it('is active only in the foreground with a known connection, and notifies on edges', () => {
    const appState = signal('active')
    const connected = signal<boolean | null>(null)
    const lifecycle = createNativeLifecycle({ appState, connected })
    const changed = vi.fn()
    lifecycle.subscribe(changed)
    expect(lifecycle.active()).toBe(false)
    connected.set(true)
    expect(lifecycle.active()).toBe(true)
    appState.set('inactive')
    appState.set('background')
    expect(lifecycle.active()).toBe(false)
    appState.set('active')
    connected.set(false)
    expect(changed).toHaveBeenCalledTimes(4)
    lifecycle.dispose()
    connected.set(true)
    expect(changed).toHaveBeenCalledTimes(4)
  })
})
