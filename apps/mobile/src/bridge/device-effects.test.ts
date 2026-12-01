import { describe, expect, it, vi } from 'vitest'
import { createDeviceEffects } from './device-effects'

const live = { link: {}, document: 'doc-1', epoch: 1 }

// Characterization: the PWA's external-link rule (HTTPS, no userinfo), checked before the
// native confirmation.
describe('device effects: openExternal', () => {
  it.each(['http://x.test/', 'https://user:pw@x.test/', 'javascript:alert(1)', 'not a url'])(
    'refuses %s before asking',
    async (url) => {
      const confirmOpen = vi.fn(async () => true)
      const openUrl = vi.fn(async () => {})
      const { effects } = createDeviceEffects({ confirmOpen, openUrl }, () => live)
      await expect(effects.openExternal(url)).rejects.toThrow('Only HTTPS links can be opened.')
      expect(confirmOpen).not.toHaveBeenCalled()
      expect(openUrl).not.toHaveBeenCalled()
    },
  )

  it('opens the normalized HTTPS URL after the confirmation', async () => {
    const openUrl = vi.fn(async () => {})
    const { effects } = createDeviceEffects({ confirmOpen: async () => true, openUrl }, () => live)
    await effects.openExternal('https://X.test/a b')
    expect(openUrl).toHaveBeenCalledWith('https://x.test/a%20b')
  })
})
