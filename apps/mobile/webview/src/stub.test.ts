// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MOBILE_BRIDGE_LIMITS, MOBILE_BRIDGE_UPDATE } from '@phosphor/shared/mobile-bridge'
import { createNativeEnd } from './__fixtures__/native'
import { NOT_SENT, UNKNOWN } from './calls'
import { BRIDGE_STOPPED, READY_DEADLINE_MS, createRealmStub } from './stub'
import { connectRealmWire } from './wire'

vi.mock('@phosphor/shared/browser-image-clipboard', () => ({
  readBrowserImage: vi.fn(async () => ({ data: 'aGk=', mimeType: 'image/png' })),
  writeBrowserImage: vi.fn(async () => {}),
}))

function setup() {
  const native = createNativeEnd()
  const options = {
    back: vi.fn(() => true),
    authorityChanged: vi.fn(),
    platform: 'darwin' as const,
  }
  const stub = createRealmStub(connectRealmWire(native.relay, 'doc'), options)
  return { native, options, ...stub }
}
const prompt = { type: 'prompt', id: 'p1', message: 'hi' } as const

afterEach(() => vi.restoreAllMocks())

describe('createRealmStub', () => {
  it('holds invokes until the broker answers ready, then forwards them with its platform', async () => {
    const { native, api, ready } = setup()
    const prefs = api.invoke('app:getPrefs')
    expect(native.of('invoke')).toEqual([])
    native.ready('linux')
    await ready
    expect(api.platform).toBe('linux')
    const [call] = native.of('invoke')
    expect(call).toMatchObject({ channel: 'app:getPrefs', args: [] })
    native.send({ type: 'result', replyTo: call!.seq, status: 'ok', value: { theme: 'dark' } })
    await expect(prefs).resolves.toEqual({ theme: 'dark' })
  })

  it('drops omitted trailing arguments instead of sending null', () => {
    const { native, api } = setup()
    native.ready()
    void api.invoke('hosts:listFolders', 'h', undefined, undefined).catch(() => {})
    expect(native.of('invoke')[0]!.args).toEqual(['h'])
  })

  it('rejects a refusal, and answers a pi command failure as pi would', async () => {
    const { native, api } = setup()
    native.ready()
    const write = api.invoke('fs:writeFile', 'k', 'x')
    const command = api.piCommand('s1', prompt)
    const [first, second] = native.of('invoke')
    native.send({ type: 'result', replyTo: first!.seq, status: 'error', message: 'Refused.' })
    native.send({ type: 'result', replyTo: second!.seq, status: 'error', message: 'Offline.' })
    await expect(write).rejects.toThrow('Refused.')
    await expect(command).resolves.toEqual({
      type: 'response',
      command: 'prompt',
      id: 'p1',
      success: false,
      error: 'Offline.',
    })
  })

  it('sends at most sixteen calls at once and the next after an answer', () => {
    const { native, api } = setup()
    native.ready()
    for (let i = 0; i < 18; i++) void api.invoke('hosts:snapshot').catch(() => {})
    expect(native.of('invoke')).toHaveLength(16)
    native.send({ type: 'result', replyTo: native.of('invoke')[0]!.seq, status: 'ok', value: {} })
    expect(native.of('invoke')).toHaveLength(17)
  })

  it('a background settles dispatched calls unknown, never resends, and refuses new ones', async () => {
    const { native, api } = setup()
    native.ready()
    const sent = api.invoke('hosts:stopLane', 'h', 'l')
    const seq = native.of('invoke')[0]!.seq
    native.setEpoch(2)
    native.send({ type: 'lifecycle', state: 'background' })
    await expect(sent).rejects.toThrow(UNKNOWN)
    await expect(api.invoke('hosts:snapshot')).rejects.toThrow(NOT_SENT)
    // A late answer for the old call changes nothing.
    native.send({ type: 'result', replyTo: seq, status: 'ok', value: null })
    native.setEpoch(3)
    native.send({ type: 'lifecycle', state: 'foreground' })
    void api.invoke('hosts:snapshot').catch(() => {})
    expect(native.of('invoke').map((m) => m.channel)).toEqual(['hosts:stopLane', 'hosts:snapshot'])
  })

  it('accepts the share-sheet reply after background without replaying or admitting a new save', async () => {
    const { native, api } = setup()
    native.ready()
    const file = { name: 'a.txt', mime: 'text/plain', data: 'hi' }
    const saved = api.device!.save(file)
    const outcome = saved.then(
      () => 'returned',
      (error: Error) => error.message,
    )
    const [share] = native.of('device.effect')
    native.setEpoch(2)
    native.send({ type: 'lifecycle', state: 'background' })
    await expect(api.device!.save(file)).rejects.toThrow(NOT_SENT)
    native.setEpoch(3)
    native.send({ type: 'lifecycle', state: 'foreground' })
    native.send({ type: 'result', replyTo: share!.seq, status: 'ok', value: null })
    await expect(outcome).resolves.toBe('returned')
    expect(native.of('device.effect')).toHaveLength(1)
  })

  it('delivers each event to its listeners, a clone after the first, and acks the batch', () => {
    const { native, api } = setup()
    native.ready()
    const first = vi.fn()
    const second = vi.fn()
    api.onSessionPush('s1', first)
    api.onSessionPush('s1', second)
    const pty = vi.fn()
    api.onPtyStatus(pty)
    const push = { kind: 'resync' }
    const seq = native.send({ type: 'events', events: [{ topic: 'pi:event:s1', args: [push] }] })
    expect(first).toHaveBeenCalledWith(push)
    expect(second.mock.calls[0]![0]).toEqual(push)
    expect(second.mock.calls[0]![0]).not.toBe(first.mock.calls[0]![0])
    expect(native.of('ack')).toEqual([expect.objectContaining({ replyTo: seq })])
    native.send({ type: 'events', events: [{ topic: 'pty-status', args: [{}] }] })
    expect(pty).not.toHaveBeenCalled()
  })

  it('a throwing listener skips neither the other listeners, the rest of the batch nor the ack', () => {
    const { native, api } = setup()
    native.ready()
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const after = vi.fn()
    const hosts = vi.fn()
    api.onSessionPush('s1', () => {
      throw new Error('listener bug')
    })
    api.onSessionPush('s1', after)
    api.onHostsChanged(hosts)
    const seq = native.send({
      type: 'events',
      events: [
        { topic: 'pi:event:s1', args: [{ kind: 'resync' }] },
        { topic: 'hosts', args: [{}] },
      ],
    })
    expect(after).toHaveBeenCalledOnce()
    expect(hosts).toHaveBeenCalledOnce()
    expect(native.of('ack')).toEqual([expect.objectContaining({ replyTo: seq })])
    expect(logged).toHaveBeenCalledWith(expect.objectContaining({ message: 'listener bug' }))
  })

  it('answers native Back with whether the page handled it', () => {
    const { native, options } = setup()
    native.ready()
    options.back.mockReturnValueOnce(false)
    const seq = native.send({ type: 'back' })
    expect(native.of('back.result')).toEqual([
      expect.objectContaining({ replyTo: seq, handled: false }),
    ])
  })

  it('routes a lane tap through openLane and Home through history', () => {
    const { native, api } = setup()
    native.ready()
    const open = vi.fn()
    api.onHostOpenLane(open)
    native.send({ type: 'route', route: { to: 'lane', hostId: 'h', laneId: 'l' } })
    expect(open).toHaveBeenCalledWith({ hostId: 'h', laneId: 'l' })
    const popped = vi.fn()
    window.history.replaceState(null, '', '/lanes')
    window.addEventListener('popstate', popped, { once: true })
    native.send({ type: 'route', route: { to: 'home' } })
    expect(window.location.pathname).toBe('/')
    expect(popped).toHaveBeenCalled()
  })

  it('a lane tap that arrives before the shell listens is held, one at a time, for its first listener', async () => {
    const { native, api } = setup()
    native.ready()
    const tap = (laneId: string) => ({ topic: 'openLane', args: [{ hostId: 'h', laneId }] })
    native.send({ type: 'events', events: [tap('l1')] })
    native.send({ type: 'events', events: [tap('l2')] })
    const open = vi.fn()
    api.onHostOpenLane(open)
    await vi.waitFor(() => expect(open).toHaveBeenCalledWith({ hostId: 'h', laneId: 'l2' }))
    expect(open).toHaveBeenCalledTimes(1)
    const later = vi.fn()
    api.onHostOpenLane(later)
    await Promise.resolve()
    expect(later).not.toHaveBeenCalled()
  })

  it('a held lane tap is dropped when the document is revoked', async () => {
    const { native, api } = setup()
    native.ready()
    native.send({ type: 'route', route: { to: 'lane', hostId: 'h', laneId: 'l' } })
    native.send({ type: 'authority-changed' })
    const open = vi.fn()
    api.onHostOpenLane(open)
    await Promise.resolve()
    expect(open).not.toHaveBeenCalled()
  })

  it('a revoked document fails every call and never forwards another, and offers no reload', async () => {
    const { native, api, options, onStopped } = setup()
    native.ready()
    const stopped = vi.fn()
    onStopped(stopped)
    const pending = api.invoke('hosts:snapshot')
    native.send({ type: 'authority-changed' })
    await expect(pending).rejects.toThrow(BRIDGE_STOPPED)
    await expect(api.invoke('hosts:snapshot')).rejects.toThrow(BRIDGE_STOPPED)
    expect(options.authorityChanged).toHaveBeenCalledOnce()
    expect(native.of('invoke')).toHaveLength(1)
    // The native app clears page storage and loads the next document; the page waits for it.
    expect(stopped).not.toHaveBeenCalled()
  })

  it('a newer bridge version stops the page with the update message', async () => {
    const { native, ready } = setup()
    native.raw(JSON.stringify({ v: 2, document: 'doc', epoch: 1, seq: 1, type: 'back' }))
    await expect(ready).rejects.toThrow(MOBILE_BRIDGE_UPDATE)
  })

  it('serves the image clipboard in the page and never sends it', async () => {
    const { native, api } = setup()
    native.ready()
    await api.invoke('clipboard:writeImage', { data: 'aGk=', mimeType: 'image/png' })
    await expect(api.invoke('clipboard:readImage')).resolves.toMatchObject({ data: 'aGk=' })
    expect(native.of('invoke')).toEqual([])
  })

  it('turns preview bytes into one Blob URL per lane, revoking the one before', async () => {
    const create = vi.spyOn(URL, 'createObjectURL').mockReturnValueOnce('blob:a')
    create.mockReturnValueOnce('blob:b')
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const { native, api } = setup()
    native.ready()
    const request = { sessionId: 's1', path: 'a.png' }
    for (const expected of ['blob:a', 'blob:b']) {
      const url = api.invoke('hosts:filePreviewUrl', request)
      const seq = native.of('invoke').at(-1)!.seq
      const value = { mime: 'image/png', bytes: 'aGk=' }
      native.send({ type: 'result', replyTo: seq, status: 'ok', value })
      await expect(url).resolves.toBe(expected)
    }
    expect(revoke).toHaveBeenCalledWith('blob:a')
    expect(api.hostBrain).toBeUndefined()
  })

  it('refuses an upload over the stream cap, and the next invoke still completes', async () => {
    const { native, api } = setup()
    native.ready()
    const huge = 'x'.repeat(MOBILE_BRIDGE_LIMITS.streamBytes + 1)
    const upload = api.invoke('hosts:uploadAttachments', 'h', [
      { name: 'a', mimeType: 'text/plain', data: huge },
    ] as never)
    await expect(upload).rejects.toThrow(/too large/)
    const prefs = api.invoke('app:getPrefs')
    const [call] = native.of('invoke')
    expect(native.gaps).toEqual([])
    native.send({ type: 'result', replyTo: call!.seq, status: 'ok', value: { theme: 'dark' } })
    await expect(prefs).resolves.toEqual({ theme: 'dark' })
  })

  it('a refused or unreadable ready reply stops the page and opens no call', async () => {
    for (const reply of [
      { status: 'error', message: 'No.' },
      { status: 'ok', value: null },
      { status: 'ok', value: { platform: 'win32' } },
    ] as const) {
      const { native, api, ready } = setup()
      const prefs = api.invoke('app:getPrefs')
      native.send({ type: 'result', replyTo: 1, ...reply } as never)
      await expect(ready).rejects.toThrow(BRIDGE_STOPPED)
      await expect(prefs).rejects.toThrow(BRIDGE_STOPPED)
      expect(native.of('invoke')).toEqual([])
    }
  })

  it('stops when the broker never answers ready', async () => {
    vi.useFakeTimers()
    try {
      const { ready } = setup()
      vi.advanceTimersByTime(READY_DEADLINE_MS)
      await expect(ready).rejects.toThrow(BRIDGE_STOPPED)
    } finally {
      vi.useRealTimers()
    }
  })

  it('reports a wire stop after start, so the page can offer a reload', async () => {
    const { native, ready, onStopped } = setup()
    native.ready()
    await ready
    const stopped = vi.fn()
    onStopped(stopped)
    native.raw(JSON.stringify({ v: 1, document: 'doc', epoch: 1, seq: 9, type: 'back' }))
    expect(stopped).toHaveBeenCalledWith(BRIDGE_STOPPED)
  })

  it("reuses the startup prefs read once for the shell's hydration, never after a write", async () => {
    const { native, api, reuseNext } = setup()
    native.ready()
    reuseNext('app:getPrefs', { theme: 'dark' })
    await expect(api.invoke('app:getPrefs')).resolves.toEqual({ theme: 'dark' })
    expect(native.of('invoke')).toEqual([])
    void api.invoke('app:getPrefs').catch(() => {})
    expect(native.of('invoke')).toHaveLength(1)
    reuseNext('app:getPrefs', { theme: 'dark' })
    void api.invoke('app:setTheme', 'light').catch(() => {})
    void api.invoke('app:getPrefs').catch(() => {})
    expect(native.of('invoke').map((m) => m.channel)).toEqual([
      'app:getPrefs',
      'app:setTheme',
      'app:getPrefs',
    ])
  })
})
