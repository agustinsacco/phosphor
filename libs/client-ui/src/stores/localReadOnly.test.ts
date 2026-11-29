import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { LocalMachineStatus } from '@shared/ipc'

/** `LocalMachineStatus.readOnly` as the renderer reads it: main's field, nothing else. */

const load = () => import('./localReadOnly')
let push: ((status: LocalMachineStatus) => void) | undefined

beforeEach(() => {
  vi.resetModules()
  push = undefined
})
afterEach(() => vi.unstubAllGlobals())

function bridge(first: LocalMachineStatus) {
  const invoke = vi.fn(async () => first)
  vi.stubGlobal('window', {
    phosphor: {
      invoke,
      onLocalMachineChanged: (listener: (status: LocalMachineStatus) => void) => {
        push = listener
        return () => undefined
      },
    },
  })
  return invoke
}

it('follows main’s status from the first read on', async () => {
  const invoke = bridge({ mode: 'in-app', migration: 'consent-needed', readOnly: true })
  const { localReadOnly } = await load()
  expect(localReadOnly()).toBe(false)
  await Promise.resolve()
  await Promise.resolve()
  expect(localReadOnly()).toBe(true)
  push?.({ mode: 'in-app', migration: 'consent-needed' })
  expect(localReadOnly()).toBe(false)
  localReadOnly()
  expect(invoke).toHaveBeenCalledOnce()
})

it('is false where the bridge has no local machine status', async () => {
  vi.stubGlobal('window', { phosphor: { invoke: vi.fn() } })
  const { localReadOnly } = await load()
  expect(localReadOnly()).toBe(false)
})
