import { describe, expect, it, vi } from 'vitest'
import type { RemoteLanes } from '@phosphor/host-client/remote-lanes'
import { createBrowserFileBytes } from '@phosphor/remote-api/file-bytes'
import { FILE_BYTES_ERRORS, FILE_BYTES_LIMITS } from '@phosphor/shared/host-protocol-file-bytes'
import { PREVIEW_BYTES, createDeviceEffects } from './device-effects'

const ID = '0b6f8a1e-4c2d-4e8f-9a1b-2c3d4e5f6a7b'
const LANE = '7f1c2a4e-9b3d-4c5e-8f6a-1b2c3d4e5f60'

/** The lane's Host reports a file of `size` bytes; every chunk it is asked for is counted. */
function lanesServing(size: number) {
  const reads: number[] = []
  const connection = {
    call: vi.fn(async (_method: string, params: unknown) => {
      const { offset, length } = params as { offset: number; length: number }
      reads.push(offset)
      const data = Buffer.from(new Uint8Array(Math.min(length, size - offset))).toString('base64')
      return { type: 'result', id: '1', ok: true, data: { size, version: 'a'.repeat(32), data } }
    }),
  }
  const lanes: Pick<RemoteLanes, 'onLane'> = {
    onLane: (_window, _id, read) => read(connection as never, LANE),
  }
  return { lanes, reads }
}

/** The phone app's file bytes: the remote adapter's reads over the Expo device effects. */
function phoneFileBytes(size: number) {
  const host = lanesServing(size)
  const device = createDeviceEffects(
    { confirmOpen: async () => false, openUrl: async () => {} },
    () => null,
  )
  const bytes = createBrowserFileBytes({
    lanes: host.lanes,
    progress: () => {},
    effects: device.effects,
  })
  return { ...host, bytes }
}

describe('phone app file bytes: refused before the Host sends the file', () => {
  it('a download, with no way to keep the file, reads nothing', async () => {
    const { bytes, reads } = phoneFileBytes(1024)
    await expect(
      bytes.download({ sessionId: 'remote-1', path: 'notes.txt', id: ID }),
    ).rejects.toThrow(FILE_BYTES_ERRORS.failed)
    expect(reads).toEqual([])
  })

  it('a preview over the phone’s cap stops after the chunk that reports its size', async () => {
    const { bytes, reads } = phoneFileBytes(PREVIEW_BYTES + FILE_BYTES_LIMITS.chunkBytes * 4)
    await expect(bytes.previewUrl({ sessionId: 'remote-1', path: 'clip.mp4' })).rejects.toThrow()
    expect(reads.length).toBeLessThanOrEqual(1)
  })
})
