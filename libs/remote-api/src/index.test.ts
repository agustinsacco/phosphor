import { afterEach, expect, it, vi } from 'vitest'
import { compositionSmoke } from './__fixtures__/composition-smoke'

afterEach(() => vi.unstubAllGlobals())

it('reaches ready and creates a lane through the neutral adapter and Noble proof, without WebCrypto subtle', async () => {
  // The fake Host's private-key signing uses the RNG; the adapter gets its own port.
  vi.stubGlobal('crypto', { getRandomValues: crypto.getRandomValues.bind(crypto) })
  await expect(compositionSmoke()).resolves.toEqual({
    state: 'ready',
    target: { kind: 'remote', hostId: '33333333-3333-4333-8333-333333333333' },
  })
})
