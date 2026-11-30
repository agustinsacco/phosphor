import { expect, it } from 'vitest'
import type { ExtensionUIRequest } from '@phosphor/shared/rpc'
import { createExpoApprovals, REVIEW_ONLY } from './review'
import type { ReviewAnswer } from './session'
import {
  choose,
  confirmRecord,
  HANDLE,
  reviewHarness,
  type Kind,
} from './__fixtures__/review-harness'

// Review findings: the realm cannot answer a confirm or select at all, selects are reviewed
// in their own words, uncertain sends say so, and a stopped review leaves nothing behind.

const select = (
  options: string[],
  title = 'Pick one',
): Extract<ExtensionUIRequest, { method: 'select' }> => ({
  type: 'extension_ui_request',
  id: 'plain',
  method: 'select',
  title,
  options,
})
const reply = (body: Record<string, unknown>) =>
  ({ type: 'extension_ui_response', id: 'plain', ...body }) as never
const sent = (h: ReturnType<typeof reviewHarness>) => h.t.decisions as unknown[][]

it.each([
  ['a cancel of a Host-bound confirm', 'bound', { cancelled: true }],
  ['a cancel of a plain confirm', 'plain', { cancelled: true }],
] as const)('the realm cannot send %s: it would deny on the Host', async (_, kind, body) => {
  const h = reviewHarness(kind as Kind)
  const approvals = createExpoApprovals(h.deps)
  const id = h.t.dialog.request.id
  await expect(
    approvals.dialog(HANDLE, { type: 'extension_ui_response', id, ...body }),
  ).rejects.toThrow(REVIEW_ONLY)
  expect(h.t.decisions).toEqual([])
  expect(h.t.reopened).toEqual([[HANDLE, h.t.dialog.request]])
})

it.each([
  ['the permission gate', ['Yes', 'No'], { value: 'Yes' }],
  ['an unrecognised permission choice', ['Proceed', 'Keep editing'], { value: 'Proceed' }],
  ['a four-option question', ['A', 'B', 'C', 'D'], { value: 'C' }],
  ['a cancelled select', ['Proceed', 'Keep editing'], { cancelled: true }],
])('the realm cannot answer a select: %s', async (_, options, body) => {
  const h = reviewHarness('plain')
  h.t.dialog.request = select(options)
  await expect(createExpoApprovals(h.deps).dialog(HANDLE, reply(body))).rejects.toThrow(REVIEW_ONLY)
  expect(h.t.decisions).toEqual([])
})

it('an input reply is ordinary and goes once; an unknown dialog is refused', async () => {
  const h = reviewHarness('plain')
  h.t.dialog.request = {
    type: 'extension_ui_request',
    id: 'plain',
    method: 'input',
    title: 'Name the branch',
  }
  const approvals = createExpoApprovals(h.deps)
  await approvals.dialog(HANDLE, reply({ value: 'topic' }))
  expect(sent(h)).toEqual([[1, HANDLE, reply({ value: 'topic' })]])
  await expect(
    approvals.dialog(HANDLE, { type: 'extension_ui_response', id: 'gone', value: 'x' }),
  ).rejects.toThrow('no longer pending')
})

it('reviews a four-option select in its own words; every option, a recognised deny included, needs the biometric', async () => {
  for (const [pick, biometrics] of [
    ['Always', 1],
    ['No', 1],
  ] as const) {
    const h = reviewHarness('plain')
    h.t.dialog.request = select(['Yes', 'No', 'Always', 'Never'], 'Allow this tool?')
    h.t.answer = choose(pick)
    await expect(createExpoApprovals(h.deps).review(h.ref)).resolves.toBe(
      pick === 'No' ? 'denied' : 'approved',
    )
    expect(h.t.sheets[0]?.choices.map((c) => c.label)).toEqual(['Yes', 'No', 'Always', 'Never'])
    expect(h.t.biometrics).toBe(biometrics)
    expect(sent(h)).toEqual([[1, HANDLE, reply({ value: pick }), { replay: false, fence: 7 }]])
  }
})

it('an unrecognised permission choice needs the biometric for either option', async () => {
  for (const pick of ['Proceed', 'Keep editing']) {
    const h = reviewHarness('plain')
    h.t.dialog.request = select(['Proceed', 'Keep editing'])
    h.t.answer = choose(pick)
    await createExpoApprovals(h.deps).review(h.ref)
    expect(h.t.biometrics).toBe(1)
  }
})

it('a timed select whose age is unknown offers only its deny', async () => {
  const h = reviewHarness('plain')
  h.t.dialog.request = { ...select(['Yes', 'No']), timeout: 60_000 }
  h.t.dialog.ageUnknown = true
  h.t.answer = choose('deny')
  await expect(createExpoApprovals(h.deps).review(h.ref)).resolves.toBe('denied')
  expect(h.t.sheets[0]?.choices).toEqual([{ label: 'No', tone: 'deny' }])
  expect(h.t.biometrics).toBe(1)
})

it('a select option whose wording only looks like a deny is never sent without the biometric', async () => {
  const h = reviewHarness('plain')
  // An extension may name any option "No"; the label says nothing about what it does.
  h.t.dialog.request = select(['Yes', 'No'], 'Allow this tool?')
  h.t.answer = choose('No')
  h.t.biometric = async () => 'cancelled'
  await expect(createExpoApprovals(h.deps).review(h.ref)).resolves.toBe('cancelled')
  expect(h.t.biometrics).toBe(1)
  expect(sent(h)).toEqual([])
})

it.each([
  ['still pending', 'pending', 'unknown', 0],
  ['settled as approved', 'approved', 'approved', 1],
] as const)(
  'a machine decision whose receipt is lost re-reads once: %s',
  async (_, state, outcome, decided) => {
    const h = reviewHarness('machine')
    h.t.receipt = 'unknown'
    h.t.afterSend = () => h.t.later.push(confirmRecord('machine', { state }))
    await expect(createExpoApprovals(h.deps).review(h.ref)).resolves.toBe(outcome)
    expect(h.t.decisions).toHaveLength(1)
    expect(h.t.decided).toBe(decided)
  },
)

it('a lane answer that reached the wire is unknown unless a bound record settles it', async () => {
  const lost = new Error('Remote lane unavailable.')
  const bound = reviewHarness('bound')
  bound.t.respondError = lost
  bound.t.afterSend = () => bound.t.later.push(confirmRecord('bound', { state: 'approved' }))
  await expect(createExpoApprovals(bound.deps).review(bound.ref)).resolves.toBe('approved')
  const plain = reviewHarness('plain')
  plain.t.respondError = lost
  await expect(createExpoApprovals(plain.deps).review(plain.ref)).resolves.toBe('unknown')
  const refused = reviewHarness('plain')
  refused.t.respondError = Object.assign(new Error('x'), { result: { status: 'not-sent' } })
  await expect(createExpoApprovals(refused.deps).review(refused.ref)).resolves.toBe('changed')
  for (const h of [bound, plain, refused]) expect(h.t.decisions).toHaveLength(1)
})

it('stopping an untimed review closes its sheet and does not reopen the dialog', async () => {
  const h = reviewHarness('bound')
  const approvals = createExpoApprovals(h.deps)
  h.t.answer = () => new Promise<ReviewAnswer>(() => {})
  const outcome = approvals.review(h.ref)
  await new Promise((r) => setTimeout(r, 5))
  approvals.cancelAll()
  await expect(outcome).resolves.toBe('cancelled')
  expect(h.t.dismissed).toBe(1)
  expect(h.t.reopened).toEqual([])
  expect(h.t.decisions).toEqual([])
})

it('a cancel after the owner changed reopens nothing in the new document', async () => {
  const h = reviewHarness('plain')
  h.t.answer = async () => {
    h.t.authority = { ...h.t.authority!, document: 'other' }
    return 'cancel'
  }
  await expect(createExpoApprovals(h.deps).review(h.ref)).resolves.toBe('cancelled')
  expect(h.t.reopened).toEqual([])
})

it.each(['machine', 'bound'] as const)(
  'a %s receipt after a lifecycle fence reports the outcome but fires no confirmation',
  async (kind) => {
    const h = reviewHarness(kind)
    h.t.afterSend = () => (h.t.authority = null)
    await expect(createExpoApprovals(h.deps).review(h.ref)).resolves.toBe('approved')
    expect(h.t.decided).toBe(0)
  },
)

it('a sheet that cannot be closed from code keeps the review slot until it is answered', async () => {
  const h = reviewHarness('machine')
  h.t.dismissable = false
  let answer!: (value: ReviewAnswer) => void
  h.t.answer = () => new Promise((r) => (answer = r))
  const approvals = createExpoApprovals(h.deps)
  const first = approvals.review(h.ref)
  await new Promise((r) => setTimeout(r, 5))
  approvals.cancelAll()
  await expect(first).resolves.toBe('cancelled')
  await expect(approvals.review(h.ref)).resolves.toBe('busy')
  answer(1)
  await new Promise((r) => setTimeout(r, 5))
  h.t.answer = choose('deny')
  await expect(approvals.review(h.ref)).resolves.toBe('denied')
  expect(h.t.decisions).toHaveLength(1)
})

it.each([
  [
    'a dialog resolved before the review',
    'plain',
    (h: ReturnType<typeof reviewHarness>) => (h.t.dialogOpen = false),
    'dialog-gone',
  ],
  [
    'a machine record no longer pending',
    'machine',
    (h: ReturnType<typeof reviewHarness>) =>
      (h.t.record = confirmRecord('machine', { state: 'approved' })),
    'record-mismatch',
  ],
  [
    'a fence moved under the sheet',
    'plain',
    (h: ReturnType<typeof reviewHarness>) => {
      h.t.answer = async (sheet) => {
        h.t.dialog.fence = 8
        return choose('approve')(sheet)
      }
    },
    'pin-lost:fence',
  ],
  [
    'a Host record that changed before the send',
    'bound',
    (h: ReturnType<typeof reviewHarness>) =>
      h.t.later.push(confirmRecord('bound', { digest: 'b'.repeat(64) })),
    'record-changed',
  ],
  [
    'an answer the Host refused',
    'plain',
    (h: ReturnType<typeof reviewHarness>) =>
      (h.t.respondError = Object.assign(new Error('x'), { result: { status: 'rejected' } })),
    'receipt-rejected',
  ],
] as const)(
  'a changed outcome names why, without request text: %s',
  async (_, kind, setup, why) => {
    const h = reviewHarness(kind as Kind)
    setup(h)
    await expect(createExpoApprovals(h.deps).review(h.ref)).resolves.toBe('changed')
    expect(h.t.diagnoses).toEqual([why])
  },
)
