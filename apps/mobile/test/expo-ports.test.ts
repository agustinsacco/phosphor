import { expoDevicePorts } from '../src/shell/expo-ports'
import { isAvailableAsync, shareAsync } from 'expo-sharing'

const mockWrite = jest.fn()
const mockRemove = jest.fn()
jest.mock('expo-crypto', () => ({ randomUUID: () => 'test-share' }))
jest.mock('expo-sharing', () => ({ isAvailableAsync: jest.fn(), shareAsync: jest.fn() }))
jest.mock('expo-file-system', () => ({
  Paths: { cache: 'file:///cache' },
  Directory: class {
    uri = 'file:///cache/private'
    create() {}
    delete() {
      mockRemove()
    }
  },
  File: class {
    constructor(
      private mockDir: { uri: string },
      private mockName: string,
    ) {}
    get uri() {
      return `${this.mockDir.uri}/${this.mockName}`
    }
    write(bytes: Uint8Array) {
      mockWrite(bytes)
    }
  },
}))

it('shares a named, private cache file with the original bytes and MIME type', async () => {
  jest.mocked(isAvailableAsync).mockResolvedValue(true)
  const bytes = Uint8Array.of(0, 42, 255)
  await expoDevicePorts.share!({ name: 'report.pdf', mime: 'application/pdf', bytes })
  expect(mockWrite).toHaveBeenCalledWith(bytes)
  expect(shareAsync).toHaveBeenCalledWith('file:///cache/private/report.pdf', {
    mimeType: 'application/pdf',
  })
})

it('does not write anything when the share sheet is unavailable', async () => {
  mockWrite.mockClear()
  jest.mocked(isAvailableAsync).mockResolvedValue(false)
  await expect(
    expoDevicePorts.share?.({
      name: 'report.pdf',
      mime: 'application/pdf',
      bytes: Uint8Array.of(1),
    }),
  ).rejects.toThrow(/available in the phone app/)
  expect(mockWrite).not.toHaveBeenCalled()
})
