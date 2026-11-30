import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { DEFAULT_CONTROL_URL } from '@phosphor/shared/control-api'
import { parseNativeConfig } from './config'

const app = JSON.parse(readFileSync(path.join(import.meta.dirname, '../../app.json'), 'utf8'))
const good = {
  phosphor: {
    controlUrl: 'https://control.fixture.invalid',
    supabase: { url: 'https://auth.fixture.invalid', key: 'sb_publishable_fixturefixture' },
  },
}

describe('parseNativeConfig', () => {
  it('reads the shipped app.json: hosted Control, a publishable key, push off', () => {
    const config = parseNativeConfig(app.expo.extra)
    expect(config).not.toBeNull()
    expect(config!.controlUrl).toBe(DEFAULT_CONTROL_URL)
    expect(config!.supabase.key).toMatch(/^sb_publishable_/)
    expect(config!.nativePush).toBe(false)
  })

  it('refuses secret keys, non-https or non-origin URLs and junk', () => {
    expect(parseNativeConfig(good)).toMatchObject({ nativePush: false })
    const variants = [
      {
        ...good.phosphor,
        supabase: { ...good.phosphor.supabase, key: 'sb_secret_fixturefixture' },
      },
      { ...good.phosphor, controlUrl: 'http://control.fixture.invalid' },
      { ...good.phosphor, controlUrl: 'https://control.fixture.invalid/' },
      { ...good.phosphor, controlUrl: 'https://user@control.fixture.invalid' },
      {
        ...good.phosphor,
        supabase: { ...good.phosphor.supabase, url: 'https://auth.fixture.invalid:8443' },
      },
      { ...good.phosphor, nativePush: 'yes' },
    ]
    for (const phosphor of variants) expect(parseNativeConfig({ phosphor })).toBeNull()
    expect(parseNativeConfig(undefined)).toBeNull()
  })

  it('shell defaults to native; web accepted; other values refuse the config', () => {
    expect(parseNativeConfig(good)?.shell).toBe('native')
    for (const shell of ['native', 'web'] as const)
      expect(parseNativeConfig({ phosphor: { ...good.phosphor, shell } })?.shell).toBe(shell)
    for (const shell of ['WEB', '', true, null])
      expect(parseNativeConfig({ phosphor: { ...good.phosphor, shell } })).toBeNull()
  })
})
