// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { useOpRead } from './useOpRead'

/* useOpRead, as the policy, changes and bound-dialog reads use it: it reads on mount, on
 * focus, on its machine's change of its kind and every 30 s when polling; an error clears
 * the data; a reply older than the newest read is dropped. */

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('reads on mount, focus, a matching change and the poll; an error clears the data', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  let changed: ((e: { machine: string; kind: string }) => void) | undefined
  vi.stubGlobal('phosphor', {
    onOpsChanged: (listener: typeof changed) => {
      changed = listener
      return () => (changed = undefined)
    },
  })
  const load = vi.fn<() => Promise<string>>().mockResolvedValue('first')
  const seen: { data: string | null; error: unknown }[] = []
  const Probe = () => {
    const { data, error } = useOpRead(load, 'm', 'confirm', true)
    seen.push({ data, error })
    return null
  }
  const root = createRoot(document.createElement('div'))
  try {
    await act(async () => root.render(<Probe />))
    expect(load).toHaveBeenCalledTimes(1)
    expect(seen.at(-1)).toEqual({ data: 'first', error: null })
    await act(async () => {
      window.dispatchEvent(new Event('focus'))
    })
    expect(load).toHaveBeenCalledTimes(2)
    await act(async () => changed?.({ machine: 'host:m', kind: 'policy' }))
    expect(load).toHaveBeenCalledTimes(2)
    await act(async () => changed?.({ machine: 'host:m', kind: 'confirm' }))
    expect(load).toHaveBeenCalledTimes(3)
    load.mockRejectedValueOnce(new Error('down'))
    await act(async () => vi.advanceTimersByTimeAsync(30_000))
    expect(load).toHaveBeenCalledTimes(4)
    expect(seen.at(-1)?.data).toBeNull()
    expect(seen.at(-1)?.error).toBeInstanceOf(Error)
  } finally {
    act(() => root.unmount())
  }
})

it('drops a reply older than the newest read', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('phosphor', {})
  let slow!: (value: string) => void
  const load = vi
    .fn<() => Promise<string>>()
    .mockImplementationOnce(() => new Promise((resolve) => (slow = resolve)))
    .mockResolvedValueOnce('newer')
  const seen: (string | null)[] = []
  const Probe = () => {
    seen.push(useOpRead(load, 'm', 'confirm').data)
    return null
  }
  const root = createRoot(document.createElement('div'))
  try {
    await act(async () => root.render(<Probe />))
    await act(async () => {
      window.dispatchEvent(new Event('focus'))
    })
    expect(seen.at(-1)).toBe('newer')
    await act(async () => slow('older'))
    expect(seen.at(-1)).toBe('newer')
  } finally {
    act(() => root.unmount())
  }
})
