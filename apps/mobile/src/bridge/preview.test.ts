import { describe, expect, it } from 'vitest'
import type { PhosphorApi } from '@phosphor/shared/ipc'
import { createPreviews } from '../../webview/src/previews'
import { createDeviceEffects } from './device-effects'
import { createInvokeRouter } from './router'

/** The broker's preview path, end to end: the adapter's stash, the router, the realm's decoder. */
function previewRouter(mime: string, bytes: Uint8Array<ArrayBuffer>) {
  const device = createDeviceEffects(
    { confirmOpen: async () => false, openUrl: async () => {} },
    () => null,
  )
  const api = {
    invoke: async () => device.effects.preview!.create(bytes, mime),
  } as unknown as PhosphorApi
  return createInvokeRouter({
    phase: () => 'ready',
    active: () => true,
    restored: async () => {},
    api: () => api,
    opsGuard: { admitInvoke: () => ({ ok: true }) },
    cancelSignIn: () => {},
    device,
  })
}

describe('hosts:filePreviewUrl crosses as {mime, bytes} (contract §1.2)', () => {
  it('the realm decoder turns the router result into a Blob of the same bytes', async () => {
    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 255])
    const request = { hostId: 'h', sessionId: 'lane-1', path: 'a.png' }
    const outcome = await previewRouter('image/png', bytes)(
      'hosts:filePreviewUrl',
      [request],
      () => {},
    )
    expect(outcome.status).toBe('ok')
    const blobs: Blob[] = []
    const previews = createPreviews({
      createObjectURL: (blob) => (blobs.push(blob as Blob), `blob:realm/${blobs.length}`),
      revokeObjectURL: () => {},
    })
    const value = outcome.status === 'ok' ? outcome.value : null
    expect(previews.adopt(request, value)).toBe('blob:realm/1')
    expect(blobs[0]!.type).toBe('image/png')
    expect(new Uint8Array(await blobs[0]!.arrayBuffer())).toEqual(bytes)
  })
})
