import { afterEach, describe, expect, it, vi } from 'vitest'
import { HOST_LIMITS } from '@phosphor/shared/host-protocol'
import { fakeSocketModule } from './__fixtures__/host'
import { CLOSE_CONFIRM_MS, createNativeSocketOpener, OPEN_TIMEOUT_MS } from './native-socket'

const URL = 'wss://fixture.tail.ts.net:47615/v1/stream'
afterEach(() => vi.useRealTimers())

async function opened() {
  const native = fakeSocketModule()
  const open = createNativeSocketOpener(native)
  const pending = open(URL)
  native.emit('onOpen', { id: 'ps-1' })
  return { native, socket: await pending }
}

describe('createNativeSocketOpener', () => {
  it('dials only a Host stream URL over wss', async () => {
    const native = fakeSocketModule()
    const open = createNativeSocketOpener(native)
    for (const url of [
      'ws://fixture.tail.ts.net/v1/stream',
      'wss://user@fixture.tail.ts.net/v1/stream',
      'wss://fixture.tail.ts.net/v1/stream?x=1',
      'wss://fixture.tail.ts.net/other',
    ])
      await expect(open(url)).rejects.toThrow('offline')
    expect(native.connected).toEqual([])
  })

  it('opens, delivers text frames and reports the close code once', async () => {
    const { native, socket } = await opened()
    expect(socket.isOpen()).toBe(true)
    const texts: string[] = []
    const closes: number[] = []
    socket.onMessage((text) => texts.push(text))
    socket.onClose((code) => closes.push(code))
    native.emit('onMessage', { id: 'ps-1', text: '{"type":"ready"}' })
    native.emit('onClose', { id: 'ps-1', code: 4403 })
    native.emit('onClose', { id: 'ps-1', code: 1000 })
    await vi.waitFor(() => expect(closes).toEqual([4403]))
    expect(texts).toEqual(['{"type":"ready"}'])
    expect(socket.isOpen()).toBe(false)
  })

  it('closes 4400 on binary or over-size frames, like openHostSocket', async () => {
    const { native, socket } = await opened()
    const texts: string[] = []
    socket.onMessage((text) => texts.push(text))
    native.emit('onMessage', { id: 'ps-1', binary: true })
    native.emit('onMessage', { id: 'ps-1', text: 'x'.repeat(HOST_LIMITS.outboundFrameBytes + 1) })
    await vi.waitFor(() => expect(native.closed.map((c) => c.code)).toEqual([4400, 4400]))
    expect(texts).toEqual([])
  })

  it('bounds close codes and reasons', async () => {
    const { native, socket } = await opened()
    socket.close(1006, 'é'.repeat(100))
    expect(native.closed[0]!.code).toBe(1000)
    expect(new TextEncoder().encode(native.closed[0]!.reason).length).toBeLessThanOrEqual(123)
  })

  it('fails an open that never completes, and settles a close the native side never confirms', async () => {
    vi.useFakeTimers()
    const native = fakeSocketModule()
    const pending = createNativeSocketOpener(native)(URL)
    const failure = expect(pending).rejects.toThrow('offline')
    await vi.advanceTimersByTimeAsync(OPEN_TIMEOUT_MS)
    await failure

    const open = createNativeSocketOpener(native)
    const next = open(URL)
    native.emit('onOpen', { id: 'ps-1' })
    await vi.advanceTimersByTimeAsync(0)
    const socket = await next
    const closes: number[] = []
    socket.onClose((code) => closes.push(code))
    native.close = (id, code, reason) => void native.closed.push({ id, code, reason })
    socket.close(1000, 'Closed')
    await vi.advanceTimersByTimeAsync(CLOSE_CONFIRM_MS)
    expect(closes).toEqual([1006])
  })
})
