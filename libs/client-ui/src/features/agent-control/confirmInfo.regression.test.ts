import { expect, it } from 'vitest'
import { parseConfirmInfo } from './agentOps'

/* State and origin kind are exact members, as the phone app's parser has them. */

const INFO = {
  confirmId: '00000000-0000-4000-8000-000000000001',
  digest: 'ab'.repeat(32),
  state: 'pending',
  origin: { kind: 'machine', label: 'Studio' },
  op: 'archive.purge',
  title: 'Purge archive',
  message: 'Purge one archived lane.',
  items: [
    {
      hostId: '00000000-0000-4000-8000-000000000002',
      op: 'archive.purge',
      ids: ['a'],
      labels: ['A'],
    },
  ],
  expiresAt: 1_900_000_000_000,
}

it.each([
  ['a state that only stringifies to a member', { state: ['pending'] }],
  [
    'an origin kind that only stringifies to a member',
    { origin: { kind: ['machine'], label: 'x' } },
  ],
])('refuses %s', (_, change) => {
  expect(() => parseConfirmInfo({ ...INFO, ...change })).toThrow(
    'This machine returned data that Phosphor could not read.',
  )
})
