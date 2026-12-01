import { describe, expect, it } from 'vitest'
import { deferred } from './__fixtures__/broker'
import type { BrokerStorageFile } from './broker-storage'
import { createOwnerMarker } from './owner-marker'

const TAG = 'a'.repeat(64)

function diskFile(text?: string) {
  const file: BrokerStorageFile & { text?: string; next?: Promise<void> } = {
    text,
    get exists() {
      return file.text !== undefined
    },
    textSync: () => file.text ?? '',
    async write(next) {
      if (file.next) await file.next
      file.text = next
    },
  }
  return file
}

describe('createOwnerMarker (contract §3.5)', () => {
  it('reads the stored tag, and a relaunch reads what a settled write stored', async () => {
    const file = diskFile('none')
    const marker = createOwnerMarker(file)
    expect(marker.read()).toBe('none')
    await marker.write(TAG)
    expect(marker.read()).toBe(TAG)
    expect(createOwnerMarker(diskFile(file.text)).read()).toBe(TAG)
  })

  it('an absent or malformed file reads as unknown', () => {
    expect(createOwnerMarker(diskFile()).read()).toBeNull()
    expect(createOwnerMarker(diskFile('someone')).read()).toBeNull()
  })

  it('reads unknown while a write is in flight and after it failed', async () => {
    const file = diskFile('none')
    const landed = deferred<void>()
    file.next = landed.promise
    const marker = createOwnerMarker(file)
    const writing = marker.write(TAG)
    expect(marker.read()).toBeNull()
    landed.reject(new Error('disk full'))
    await expect(writing).rejects.toThrow('disk full')
    expect(marker.read()).toBeNull()
  })
})
