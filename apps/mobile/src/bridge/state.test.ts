import { describe, expect, it } from 'vitest'
import { admits, phaseOf, transition, type Authority } from './state'

const base: Authority = {
  phase: 'ready',
  owner: 'a',
  session: 's',
  client: 'c',
  active: true,
}
const at = (patch: Partial<Authority>): Authority => ({ ...base, ...patch })

describe('broker state table (STATE.md)', () => {
  it.each([
    [
      'T1 restore settles signed out',
      at({ phase: 'restoring', owner: null, session: null, client: null }),
      at({ phase: 'signed-out', owner: null, session: null, client: null }),
      ['release-held'],
    ],
    [
      'T2 first owner signs in',
      at({ phase: 'signing-in', owner: null, session: null, client: null }),
      at({ phase: 'registering', client: null }),
      ['fence', 'adopt-owner', 'post-lifecycle', 'refresh'],
    ],
    [
      'first client registration is not fenced',
      at({ phase: 'registering', client: null }),
      base,
      [],
    ],
    ['T3 client changed', base, at({ client: 'd' }), ['fence', 'post-lifecycle']],
    ['same owner, new session', base, at({ session: 't' }), ['fence', 'post-lifecycle']],
    [
      'T4 sign-out',
      base,
      at({ phase: 'signed-out', owner: null, session: null, client: null }),
      ['fence', 'revoke-document', 'reset-adapter'],
    ],
    [
      'T5 owner change',
      base,
      at({ owner: 'b', session: 't' }),
      ['fence', 'revoke-document', 'reset-adapter', 'refresh'],
    ],
    ['T6 background', base, at({ active: false }), ['fence', 'post-lifecycle']],
    ['T7 foreground', at({ active: false }), base, ['fence', 'post-lifecycle', 'refresh']],
    ['no change', base, base, []],
  ] as const)('%s', (_name, prev, next, effects) => {
    expect(transition(prev, next)).toEqual(effects)
  })

  it('maps the native account to broker phases', () => {
    expect(phaseOf(null, null)).toBe('unconfigured')
    expect(phaseOf({ status: 'restoring' }, null)).toBe('restoring')
    const signedIn = {
      status: 'signed-in',
      user: { id: 'u', login: null, name: null },
      sessionId: 's',
      remembered: true,
    } as const
    expect(phaseOf(signedIn, null)).toBe('registering')
    expect(phaseOf(signedIn, 'c')).toBe('ready')
  })

  it('admits by account phase (contract §1.1)', () => {
    expect(admits('signed-out', 'any')).toBe(true)
    expect(admits('unconfigured', 'any')).toBe(false)
    expect(admits('signed-out', 'signed-in')).toBe(false)
    expect(admits('registering', 'signed-in')).toBe(true)
    expect(admits('registering', 'ready')).toBe(false)
    expect(admits('ready', 'ready')).toBe(true)
  })
})
