import { expect, it } from 'vitest'
import { parseConfirmInfo } from './agentOps'

/* What agentOps accepts as a confirm.info / confirm.list entry, before the parser moved. */

const UUID = '00000000-0000-4000-8000-000000000001'
const HOST = '00000000-0000-4000-8000-000000000002'
const INFO = {
  confirmId: UUID,
  digest: 'ab'.repeat(32),
  state: 'pending',
  origin: { kind: 'machine', label: 'Studio' },
  op: 'archive.purge',
  title: 'Purge archive',
  message: 'Purge one archived lane.',
  reason: 'Clean up',
  items: [{ hostId: HOST, op: 'archive.purge', ids: ['a'], labels: ['A'] }],
  expiresAt: 1_900_000_000_000,
  dialogId: 'dialog-1',
}

it('keeps a full entry, without origin.lane, batchId or unknown keys', () => {
  expect(
    parseConfirmInfo({
      ...INFO,
      origin: { ...INFO.origin, lane: 'host:x/lane:y' },
      batchId: 'b',
      extra: 1,
    }),
  ).toStrictEqual({
    status: 'confirm',
    confirmId: UUID,
    digest: INFO.digest,
    title: INFO.title,
    message: INFO.message,
    items: INFO.items,
    expiresAt: INFO.expiresAt,
    op: INFO.op,
    state: 'pending',
    origin: { kind: 'machine', label: 'Studio' },
    reason: 'Clean up',
    dialogId: 'dialog-1',
  })
})

it('drops absent optional fields and keeps an empty dialog id', () => {
  const { reason: _reason, dialogId: _dialogId, ...bare } = INFO
  const parsed = parseConfirmInfo(bare)
  expect('reason' in parsed || 'dialogId' in parsed).toBe(false)
  expect(parseConfirmInfo({ ...INFO, dialogId: '' }).dialogId).toBe('')
})

it.each([
  ['no origin', { origin: undefined }],
  ['an origin that is not an object', { origin: 'machine' }],
  ['an unknown origin kind', { origin: { kind: 'other', label: 'x' } }],
  ['a non-string origin label', { origin: { kind: 'machine', label: 3 } }],
  ['an unknown state', { state: 'used' }],
  ['a non-string op', { op: 3 }],
  ['a null reason', { reason: null }],
  ['a numeric reason', { reason: 3 }],
  ['a non-string dialog id', { dialogId: 3 }],
  ['a bad digest', { digest: 'x' }],
  ['no items', { items: [] }],
])('refuses an entry with %s', (_, change) => {
  expect(() => parseConfirmInfo({ ...INFO, ...change })).toThrow(
    'This machine returned data that Phosphor could not read.',
  )
})
