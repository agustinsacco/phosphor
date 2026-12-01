import { describe, expect, it } from 'vitest'
import { deferred } from './__fixtures__/broker'
import { BROKER_STORAGE_CHARS, createBrokerStorage, type BrokerStorageFile } from './broker-storage'

function memoryFile(text?: string) {
  const writes: string[] = []
  const held: ReturnType<typeof deferred<void>>[] = []
  const file: BrokerStorageFile & { writes: string[]; held: typeof held; hold: boolean } = {
    writes,
    held,
    hold: false,
    exists: text !== undefined,
    textSync: () => text ?? '',
    async write(next) {
      writes.push(next)
      if (!file.hold) return
      const gate = deferred<void>()
      held.push(gate)
      await gate.promise
    },
  }
  return file
}

describe('createBrokerStorage (contract §3.5)', () => {
  it('serves the stored record synchronously and survives a relaunch', async () => {
    const first = memoryFile('{"a":"1"}')
    const storage = createBrokerStorage(first)
    expect(storage.getItem('a')).toBe('1')
    storage.setItem('b', '2')
    await storage.flushed()
    const relaunch = createBrokerStorage(memoryFile(first.writes.at(-1)))
    expect(relaunch.getItem('a')).toBe('1')
    expect(relaunch.getItem('b')).toBe('2')
    expect(relaunch.getItem('c')).toBeNull()
  })

  it('an absent, unreadable or oversized file starts empty', () => {
    expect(createBrokerStorage(memoryFile()).getItem('a')).toBeNull()
    expect(createBrokerStorage(memoryFile('{not json')).getItem('a')).toBeNull()
    expect(createBrokerStorage(memoryFile('["a"]')).getItem('0')).toBeNull()
    const big = JSON.stringify({ a: 'x'.repeat(BROKER_STORAGE_CHARS) })
    expect(createBrokerStorage(memoryFile(big)).getItem('a')).toBeNull()
  })

  it('one write in flight; later changes coalesce into one next write', async () => {
    const file = memoryFile()
    file.hold = true
    const storage = createBrokerStorage(file)
    storage.setItem('a', '1')
    storage.setItem('a', '2')
    storage.setItem('b', '3')
    expect(file.writes).toEqual(['{"a":"1"}'])
    file.held[0]!.resolve()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(file.writes).toEqual(['{"a":"1"}', '{"a":"2","b":"3"}'])
    file.held[1]!.resolve()
    await storage.flushed()
    expect(file.writes).toHaveLength(2)
  })

  it('refuses a value that would outgrow the file, keeping the previous one', () => {
    const storage = createBrokerStorage(memoryFile())
    storage.setItem('a', '1')
    expect(() => storage.setItem('a', 'x'.repeat(BROKER_STORAGE_CHARS))).toThrow()
    expect(storage.getItem('a')).toBe('1')
  })

  it('a failed write leaves memory intact and the next change writes again', async () => {
    const file = memoryFile()
    let fail = true
    const write = file.write
    file.write = async (text) => {
      if (fail) throw new Error('disk full')
      return write(text)
    }
    const storage = createBrokerStorage(file)
    storage.setItem('a', '1')
    await storage.flushed()
    expect(storage.getItem('a')).toBe('1')
    fail = false
    storage.setItem('b', '2')
    await storage.flushed()
    expect(file.writes.at(-1)).toBe('{"a":"1","b":"2"}')
  })
})
