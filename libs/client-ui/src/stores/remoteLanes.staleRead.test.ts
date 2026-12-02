import { afterEach, expect, it, vi } from 'vitest'
import type { HostsSnapshot } from '@shared/ipc'
import { mockRemoteHosts, MOCK_HOST_ID } from '@/dev/mockRemoteLanes'
import { refreshHostsSnapshot } from './hostsSnapshotRead'
import { attachRemoteLanesListener, useRemoteLanesStore } from './remoteLanes'

vi.mock('@/lib/monaco', () => ({ languageForPath: () => 'plaintext' }))
afterEach(() => vi.unstubAllGlobals())

/** A listener over Host reads that answer, in order, what `reads` returns. */
function attach(reads: () => Promise<HostsSnapshot>) {
  const invoke = vi.fn((channel: string) =>
    channel === 'hosts:snapshot' ? reads() : Promise.resolve(undefined),
  )
  const off = () => () => undefined
  vi.stubGlobal('window', {
    phosphor: { invoke, onHostsChanged: off, onHostAttention: off, onHostOpenLane: off },
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })
  vi.stubGlobal('document', { hasFocus: () => false })
  return attachRemoteLanesListener()
}

// The phone app's broker answers `not-sent` while the app is in the background.
it('keeps the last-known Hosts, not an error, when a later read is not answered', async () => {
  const known = structuredClone(mockRemoteHosts)
  let read = 0
  const detach = attach(() =>
    read++ === 0 ? Promise.resolve(known) : Promise.reject(new Error('Not sent.')),
  )
  try {
    await vi.waitFor(() => expect(useRemoteLanesStore.getState().snapshotStatus).toBe('ready'))
    await refreshHostsSnapshot()
    expect(read).toBe(2)
    expect(useRemoteLanesStore.getState()).toMatchObject({ snapshotStatus: 'ready' })
    expect(useRemoteLanesStore.getState().hosts[MOCK_HOST_ID]).toBe(known[MOCK_HOST_ID])
  } finally {
    detach()
  }
})

it('says the Hosts could not be read when the first read fails, and recovers on the next', async () => {
  let read = 0
  const detach = attach(() =>
    read++ === 0
      ? Promise.reject(new Error('Not sent.'))
      : Promise.resolve(structuredClone(mockRemoteHosts)),
  )
  try {
    await vi.waitFor(() => expect(useRemoteLanesStore.getState().snapshotStatus).toBe('error'))
    await refreshHostsSnapshot()
    expect(useRemoteLanesStore.getState().snapshotStatus).toBe('ready')
  } finally {
    detach()
  }
})
