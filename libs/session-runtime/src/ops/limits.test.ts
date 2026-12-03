import { expect, it } from 'vitest'
import { AGENT_POLICY_DEFAULT } from '@phosphor/shared/ops'
import { createOpLimits, effectiveLimits } from './limits'

const limits = effectiveLimits(AGENT_POLICY_DEFAULT)
const exec = (key: string) => ({
  key,
  op: 'machine.exec',
  tier: 'create' as const,
  lineage: null,
  limits,
})

it('refuses the 21st machine exec in a minute for one principal, not for another or other ops', () => {
  let now = 0
  const ops = createOpLimits(() => now)
  for (let i = 0; i < 20; i++) expect(ops.admit(exec('machine:a'))).toBeNull()
  expect(ops.admit(exec('machine:a'))).toMatchObject({
    code: 'limit',
    decision: 'denied-limit',
    text: 'Too many machine exec calls; at most 20 a minute.',
  })
  expect(ops.admit(exec('machine:b'))).toBeNull()
  expect(ops.admit({ ...exec('machine:a'), op: 'lane.list', tier: 'read' })).toBeNull()
  now = 60_001
  expect(ops.admit(exec('machine:a'))).toBeNull()
})

it('runs four machine exec commands per owner, from any callers; a fifth is busy', () => {
  const ops = createOpLimits(() => 0)
  const four = ['machine:a', 'machine:a', 'machine:b', 'machine:c'].map(() => ops.execSlot())
  expect(four.every((slot) => typeof slot === 'function')).toBe(true)
  expect(ops.execSlot()).toEqual({
    code: 'busy',
    text: 'This machine is already running 4 machine exec commands; try again shortly.',
  })
  const first = four[0]
  if (typeof first === 'function') {
    first()
    first()
  }
  expect(typeof ops.execSlot()).toBe('function')
  expect(ops.execSlot()).toMatchObject({ code: 'busy' })
})
