// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { saveChatImage } from './ChatImage'

afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it.each([
  ['image/png', 'png'],
  ['image/jpeg', 'jpg'],
  ['image/svg+xml', 'img'],
])('saves %s as original bytes in a non-renderable download', async (mimeType, extension) => {
  vi.useFakeTimers()
  const createObjectURL = vi.fn((_blob: Blob) => 'blob:image-download')
  vi.stubGlobal(
    'URL',
    class extends URL {
      static override createObjectURL = createObjectURL
    },
  )
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  saveChatImage({ type: 'image', mimeType, data: btoa('original bytes') })
  expect(click).toHaveBeenCalledOnce()
  const anchor = click.mock.contexts[0] as HTMLAnchorElement
  expect(anchor.download).toBe(`image.${extension}`)
  expect(anchor.rel).toBe('noopener')
  const blob = createObjectURL.mock.calls[0]![0] as Blob
  expect(blob.type).toBe('application/octet-stream')
  expect(await blob.text()).toBe('original bytes')
})

it("a client's device port keeps the image's original bytes and MIME", async () => {
  const save = vi.fn(async () => {})
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  vi.stubGlobal('phosphor', { device: { save, haptic: vi.fn() } })
  saveChatImage({ type: 'image', mimeType: 'image/png', data: btoa('original bytes') })
  expect(click).not.toHaveBeenCalled()
  expect(save).toHaveBeenCalledOnce()
  const [file] = save.mock.calls[0] as unknown as [{ name: string; mime: string; data: Uint8Array }]
  expect(file.name).toBe('image.png')
  expect(file.mime).toBe('image/png')
  expect(new TextDecoder().decode(file.data)).toBe('original bytes')
})
