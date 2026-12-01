// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { createNativeEnd } from './__fixtures__/native'
import { createRealmStub } from './stub'
import { connectRealmWire } from './wire'

function setup() {
  const native = createNativeEnd()
  const options = { back: vi.fn(() => true), authorityChanged: vi.fn(), platform: 'linux' as const }
  const stub = createRealmStub(connectRealmWire(native.relay, 'doc'), options)
  native.ready()
  return { native, ...stub }
}

it('the device port saves through the broker as a device.effect with base64 bytes', async () => {
  const { native, api } = setup()
  const saved = api.device!.save({ name: 'a.txt', mime: 'text/plain', data: 'hi' })
  const [sent] = native.of('device.effect')
  expect(sent!.effect).toEqual({ kind: 'save', name: 'a.txt', mime: 'text/plain', bytes: 'aGk=' })
  native.send({ type: 'result', replyTo: sent!.seq, status: 'ok', value: null })
  await expect(saved).resolves.toBeUndefined()
  const bytes = api.device!.save({ name: 'b', mime: 'image/png', data: new Uint8Array([1, 2]) })
  const [, second] = native.of('device.effect')
  expect(second!.effect).toMatchObject({ kind: 'save', bytes: 'AQI=' })
  native.send({ type: 'result', replyTo: second!.seq, status: 'error', message: 'Not saved.' })
  await expect(bytes).rejects.toThrow('Not saved.')
})

it('a haptic is one fire-and-forget device.effect', () => {
  const { native, api } = setup()
  api.device!.haptic('selection')
  expect(native.of('device.effect').map((m) => m.effect)).toEqual([
    { kind: 'haptic', style: 'selection' },
  ])
})
