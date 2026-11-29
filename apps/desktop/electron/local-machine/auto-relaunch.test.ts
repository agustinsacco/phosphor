import { expect, it } from 'vitest'
import { AUTO_RELAUNCH_CLAIMS_MAX, claimAutoRelaunch } from './auto-relaunch'

function store() {
  let claims: string[] | undefined
  return { get: () => claims, set: (next: string[]) => (claims = next) }
}

it('relaunches once per Desktop version and reason, never in a loop', () => {
  const s = store()
  expect(claimAutoRelaunch(s, '2.0.0', 'setup')).toBe(true)
  expect(claimAutoRelaunch(s, '2.0.0', 'setup')).toBe(false)
  expect(claimAutoRelaunch(s, '2.0.0', 'other')).toBe(true)
  expect(claimAutoRelaunch(s, '2.0.1', 'setup')).toBe(true)
})

it('keeps the newest claims only', () => {
  const s = store()
  for (let i = 0; i < AUTO_RELAUNCH_CLAIMS_MAX + 4; i++) claimAutoRelaunch(s, `1.0.${i}`, 'setup')
  expect(s.get()).toHaveLength(AUTO_RELAUNCH_CLAIMS_MAX)
  expect(s.get()!.at(-1)).toBe(`1.0.${AUTO_RELAUNCH_CLAIMS_MAX + 3}:setup`)
})
