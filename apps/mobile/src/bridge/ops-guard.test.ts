import { expect, it } from 'vitest'
import { OP_CATALOG } from '@phosphor/shared/ops-catalog'
import { REVIEW_ONLY } from '../native/approvals/review'
import { createOpsGuard, EXPO_REALM_WRITE_OPS, PHONE_UNAVAILABLE } from './ops-guard'

const guard = createOpsGuard()
const remote = { kind: 'remote', hostId: 'host' }
const op = (name: string, extra: Record<string, unknown> = {}) =>
  guard.admitInvoke('ops:run', [remote, { op: name, args: {}, ...extra }])

it.each(['confirm.approve', 'confirm.deny'])('%s is answered only by the native review', (name) => {
  expect(op(name, { args: { confirmId: '22222222-2222-4222-8222-222222222222' } })).toEqual({
    ok: false,
    code: 'forbidden',
    message: REVIEW_ONLY,
  })
})

it('admits the confirm reads the pending-approvals list uses', () => {
  expect(op('confirm.list')).toEqual({ ok: true })
  expect(op('confirm.status', { args: { confirmId: 'x' } })).toEqual({ ok: true })
})

it.each([
  [
    'confirm',
    { confirm: { confirmId: '22222222-2222-4222-8222-222222222222', digest: 'a'.repeat(64) } },
  ],
  ['actor', { actor: { kind: 'agent' } }],
  ['batch', { batch: { id: '22222222-2222-4222-8222-222222222222', index: 0, size: 1 } }],
])('refuses a request carrying %s: a surface never sets it', (_, extra) => {
  expect(op('lane.list', extra)).toEqual({
    ok: false,
    code: 'forbidden',
    message: PHONE_UNAVAILABLE,
  })
})

it('refuses a request the shared parser refuses', () => {
  expect(op('lane.list', { confirm: { id: 'x' } })).toMatchObject({
    ok: false,
    code: 'bad-request',
  })
})

it('refuses Brain by op and by channel', () => {
  for (const name of OP_CATALOG.map((s) => s.name).filter((n) => n.startsWith('brain.')))
    expect(op(name)).toMatchObject({ ok: false, message: PHONE_UNAVAILABLE })
  expect(op('brain.approval')).toMatchObject({ ok: false })
  for (const channel of [
    'hosts:brainAnswer',
    'hosts:brainApprovals',
    'hosts:brain',
    'brain:status',
  ])
    expect(guard.admitInvoke(channel, [])).toMatchObject({ ok: false })
})

it('admits reads and the allowlisted writes, and refuses every other write and configure read', () => {
  expect(op('lane.list')).toEqual({ ok: true })
  for (const name of EXPO_REALM_WRITE_OPS) expect(op(name), name).toEqual({ ok: true })
  for (const name of ['files.write', 'settings.set', 'policy.set', 'audit.undo', 'lane.message'])
    expect(op(name), name).toMatchObject({ ok: false, code: 'forbidden' })
  expect(op('settings.read')).toMatchObject({ ok: false })
  expect(op('no.such')).toMatchObject({ ok: false, code: 'unsupported' })
  expect(
    guard.admitInvoke('ops:run', [{ kind: 'local' }, { op: 'lane.list', args: {} }]),
  ).toMatchObject({
    ok: false,
  })
})

it('refuses a dialog reply carrying confirmed; value and cancelled reach the approval port', () => {
  const reply = (body: Record<string, unknown>) =>
    guard.admitInvoke('pi:extensionUiResponse', [
      'h',
      { type: 'extension_ui_response', id: 'd', ...body },
    ])
  expect(reply({ confirmed: true })).toEqual({
    ok: false,
    code: 'review-only',
    message: REVIEW_ONLY,
  })
  expect(reply({ confirmed: false })).toMatchObject({ ok: false })
  expect(reply({ value: 'Yes' })).toEqual({ ok: true })
  expect(reply({ cancelled: true })).toEqual({ ok: true })
  expect(guard.admitInvoke('pi:extensionUiResponse', ['h', null])).toMatchObject({ ok: false })
  expect(guard.admitInvoke('hosts:snapshot', [])).toEqual({ ok: true })
})
