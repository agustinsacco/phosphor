import { expect, it } from 'vitest'
import { androidVersionCode, mobileVersion } from './mobile-version.mjs'

it('starts from the committed Expo version and bumps the latest stable mobile tag numerically', () => {
  expect(mobileVersion([], '0.1.0', '')).toEqual({ previous: '', version: '0.1.1', code: 1001 })
  expect(
    mobileVersion(['mobile-v0.2.3', 'v9.9.9', 'mobile-v0.2.10', 'mobile-v0.3.1-rc.1'], '0.1.0', ''),
  ).toEqual({ previous: 'mobile-v0.2.10', version: '0.2.11', code: 2011 })
})

it('keeps Android upgrades monotonic through major and minor bumps', () => {
  expect(androidVersionCode('1.0.0')).toBeGreaterThan(androidVersionCode('0.999.999'))
  expect(androidVersionCode('1.2.0')).toBeGreaterThan(androidVersionCode('1.1.999'))
  expect(mobileVersion(['mobile-v0.2.10'], '0.1.0', '1.0.0').code).toBe(1_000_000)
  expect(() => mobileVersion(['mobile-v0.2.10'], '0.1.0', '0.2.10')).toThrow('must increase')
})

it.each(['0.0.0', '1.0.1000', '1.1000.0', '2100.0.1', '1.2.3-rc.1', '1.2.03'])(
  'does not silently encode %s',
  (version) => expect(() => androidVersionCode(version)).toThrow(),
)
