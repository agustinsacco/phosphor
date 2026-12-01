import { expect, it, vi } from 'vitest'
import type { ReviewAnswer } from './session'
import { createExpoApprovals, type ReviewOutcome } from './review'
import {
  choose,
  CLIENT,
  confirmRecord,
  plainDialog,
  reviewHarness,
  type Kind,
} from './__fixtures__/review-harness'

type Harness = ReturnType<typeof reviewHarness>
type Approvals = ReturnType<typeof createExpoApprovals>
interface Case {
  kinds: Kind[]
  name: string
  setup?: (h: Harness, approvals: Approvals) => void
  outcome: ReviewOutcome
  decisions: 0 | 1
}

/** Resolves the sheet only after `during` changed the world mid-prompt. */
const answerAfter =
  (during: (h: Harness, approvals: Approvals) => void, answer = 'approve') =>
  (h: Harness, approvals: Approvals) => {
    h.t.answer = async (sheet) => {
      during(h, approvals)
      return choose(answer)(sheet)
    }
  }
const deny = (h: Harness) => {
  h.t.answer = choose('deny')
}
const ALL: Kind[] = ['machine', 'bound', 'plain']
const LANES: Kind[] = ['bound', 'plain']

const CASES: Case[] = [
  { kinds: ALL, name: 'fresh-approve', outcome: 'approved', decisions: 1 },
  { kinds: ALL, name: 'fresh-deny', setup: deny, outcome: 'denied', decisions: 1 },
  {
    kinds: ['machine', 'bound'],
    name: 'stale (state ≠ pending)',
    setup: (h) => (h.t.record = confirmRecord(h.t.kind, { state: 'approved' })),
    outcome: 'changed',
    decisions: 0,
  },
  {
    kinds: LANES,
    name: 'stale (dialog resolved)',
    setup: (h) => (h.t.dialogOpen = false),
    outcome: 'changed',
    decisions: 0,
  },
  {
    kinds: ['machine', 'bound'],
    name: 'expired',
    setup: (h) => (h.t.record = confirmRecord(h.t.kind, { expiresAt: Date.now() - 1 })),
    outcome: 'expired',
    decisions: 0,
  },
  {
    kinds: ['plain'],
    name: 'expired',
    setup: (h) => (h.t.dialog.expires = Date.now() - 1),
    outcome: 'expired',
    decisions: 0,
  },
  {
    kinds: ALL,
    name: 'wrong id',
    setup: (h) => {
      h.t.record = confirmRecord(h.t.kind, {
        confirmId: '55555555-5555-4555-8555-555555555555',
        dialogId: 'other',
      })
      h.t.dialog.request = { ...h.t.dialog.request, id: 'other' }
    },
    outcome: 'changed',
    decisions: 0,
  },
  {
    kinds: ['machine', 'bound'],
    name: 'wrong digest',
    setup: (h) => h.t.later.push(confirmRecord(h.t.kind, { digest: 'b'.repeat(64) })),
    outcome: 'changed',
    decisions: 0,
  },
  {
    kinds: LANES,
    name: 'wrong fence',
    setup: answerAfter((h) => (h.t.dialog.fence = 8)),
    outcome: 'changed',
    decisions: 0,
  },
  {
    kinds: LANES,
    name: 'not controller',
    setup: (h) => (h.t.dialog.controller = 'someone-else'),
    outcome: 'unavailable',
    decisions: 0,
  },
  {
    kinds: ['plain'],
    name: 'restored timed plain dialog: approve',
    setup: (h) => (h.t.dialog.ageUnknown = true),
    outcome: 'changed',
    decisions: 0,
  },
  {
    kinds: ['plain'],
    name: 'restored timed plain dialog: deny',
    setup: (h) => {
      h.t.dialog.ageUnknown = true
      deny(h)
    },
    outcome: 'denied',
    decisions: 1,
  },
  {
    kinds: ALL,
    name: 'cancel',
    setup: (h) => (h.t.answer = async () => 'cancel' as const),
    outcome: 'cancelled',
    decisions: 0,
  },
  {
    kinds: ALL,
    name: 'background mid-prompt',
    setup: (h, approvals) => {
      h.t.answer = () => new Promise(() => {})
      setTimeout(() => approvals.cancelAll(), 5)
    },
    outcome: 'cancelled',
    decisions: 0,
  },
  {
    kinds: ALL,
    name: 'background mid-biometric',
    setup: (h, approvals) => {
      h.t.biometric = () => new Promise(() => {})
      setTimeout(() => approvals.cancelAll(), 5)
    },
    outcome: 'cancelled',
    decisions: 0,
  },
  {
    kinds: ALL,
    name: 'logout mid-prompt',
    setup: answerAfter((h) => (h.t.authority = null)),
    outcome: 'changed',
    decisions: 0,
  },
  {
    kinds: ALL,
    name: 'owner change mid-prompt',
    setup: answerAfter((h) => (h.t.authority = { ...h.t.authority!, owner: 'other' })),
    outcome: 'changed',
    decisions: 0,
  },
  {
    kinds: ALL,
    name: 'document change mid-prompt',
    setup: answerAfter((h) => (h.t.authority = { ...h.t.authority!, document: 'new' })),
    outcome: 'changed',
    decisions: 0,
  },
  {
    kinds: ALL,
    name: 'connection incarnation change mid-prompt',
    setup: answerAfter((h) => h.t.generation++),
    outcome: 'changed',
    decisions: 0,
  },
  {
    kinds: ALL,
    name: 'connection replaced mid-prompt',
    setup: answerAfter((h) => h.replaceConnection()),
    outcome: 'changed',
    decisions: 0,
  },
  {
    kinds: ALL,
    name: 'expiry while the sheet is open',
    setup: (h) => {
      if (h.t.kind === 'plain') {
        h.t.dialog.request = plainDialog(40)
        h.t.dialog.expires = Date.now() + 40
      } else h.t.record = confirmRecord(h.t.kind, { expiresAt: Date.now() + 40 })
      h.t.answer = () => new Promise(() => {})
    },
    outcome: 'expired',
    decisions: 0,
  },
  {
    kinds: ['machine', 'bound'],
    name: 'relay batch approve',
    setup: (h) =>
      (h.t.record = confirmRecord(h.t.kind, {
        items: [
          {
            hostId: HOST_B,
            op: 'lane.stop',
            ids: [],
            labels: [],
            confirmId: CONFIRM_B,
            digest: 'c'.repeat(64),
          },
        ],
      })),
    outcome: 'changed',
    decisions: 0,
  },
  {
    kinds: ALL,
    name: 'biometric unavailable',
    setup: (h) => (h.t.biometric = async () => 'unavailable'),
    outcome: 'unavailable',
    decisions: 0,
  },
  {
    kinds: ALL,
    name: 'biometric failed',
    setup: (h) => (h.t.biometric = async () => 'cancelled'),
    outcome: 'cancelled',
    decisions: 0,
  },
  {
    kinds: ALL,
    name: 'deny, biometric failed',
    setup: (h) => {
      deny(h)
      h.t.biometric = async () => 'cancelled'
    },
    outcome: 'cancelled',
    decisions: 0,
  },
  {
    kinds: ALL,
    name: 'deny, biometric unavailable',
    setup: (h) => {
      deny(h)
      h.t.biometric = async () => 'unavailable'
    },
    outcome: 'unavailable',
    decisions: 0,
  },
  {
    kinds: ALL,
    name: 'not signed in',
    setup: (h) => (h.t.authority = null),
    outcome: 'unavailable',
    decisions: 0,
  },
]
const HOST_B = '66666666-6666-4666-8666-666666666666'
const CONFIRM_B = '77777777-7777-4777-8777-777777777777'

it.each(CASES.flatMap((c) => c.kinds.map((kind) => [kind, c.name, c] as const)))(
  '%s × %s',
  async (kind, _name, c) => {
    const h = reviewHarness(kind)
    const approvals = createExpoApprovals(h.deps)
    c.setup?.(h, approvals)
    await expect(approvals.review(h.ref)).resolves.toBe(c.outcome)
    expect(h.t.decisions).toHaveLength(c.decisions)
    // Biometric only: every answer that reaches the Host, a deny included, passed the prompt.
    if (c.decisions) expect(h.t.biometrics).toBe(1)
  },
)

it('a second review while one is open is busy, and the first still sends exactly once', async () => {
  const h = reviewHarness('machine')
  const approvals = createExpoApprovals(h.deps)
  let release!: (answer: ReviewAnswer) => void
  h.t.answer = () => new Promise((r) => (release = r))
  const first = approvals.review(h.ref)
  await expect(approvals.review(h.ref)).resolves.toBe('busy')
  release(1)
  await expect(first).resolves.toBe('approved')
  expect(h.t.decisions).toHaveLength(1)
})

it.each(['machine', 'bound'] as const)(
  'a %s decision is the exact op, sent without replay',
  async (kind) => {
    const h = reviewHarness(kind)
    await createExpoApprovals(h.deps).review(h.ref)
    if (kind === 'machine')
      expect(h.t.decisions).toEqual([
        [
          { type: 'ops.run', op: 'confirm.approve', args: { confirmId: h.t.record.confirmId } },
          undefined,
          undefined,
          { replay: false },
        ],
      ])
    else
      expect(h.t.decisions).toEqual([
        [
          1,
          'remote-0123456789abcdef',
          { type: 'extension_ui_response', id: 'bound', confirmed: true },
          { replay: false, fence: 7 },
        ],
      ])
  },
)

it('answers a permission-gate select with its own allow and deny options', async () => {
  for (const answer of ['approve', 'deny'] as const) {
    const h = reviewHarness('plain')
    h.t.dialog.request = {
      type: 'extension_ui_request',
      id: 'plain',
      method: 'select',
      title: 'Dangerous command (rm -rf):\n\n  rm -rf build\n\nAllow?',
      options: ['Yes', 'No'],
    }
    h.t.answer = choose(answer === 'approve' ? 'Yes' : 'deny')
    await createExpoApprovals(h.deps).review(h.ref)
    expect(h.t.decisions).toEqual([
      [
        1,
        'remote-0123456789abcdef',
        { type: 'extension_ui_response', id: 'plain', value: answer === 'approve' ? 'Yes' : 'No' },
        { replay: false, fence: 7 },
      ],
    ])
  }
})

it('shows the Host record, not realm text, and reopens a cancelled lane dialog', async () => {
  const h = reviewHarness('machine')
  await createExpoApprovals(h.deps).review(h.ref)
  expect(h.t.sheets).toEqual([
    {
      title: 'Phosphor: Stop',
      message: 'Requested by Studio · lane.stop\n\nStop this lane',
      choices: [
        { label: 'Deny', tone: 'deny' },
        { label: 'Approve', tone: 'approve' },
      ],
    },
  ])
  const lane = reviewHarness('bound')
  lane.t.answer = async () => 'cancel' as const
  await createExpoApprovals(lane.deps).review(lane.ref)
  expect(lane.t.reopened).toEqual([['remote-0123456789abcdef', lane.t.dialog.request]])
  expect(lane.t.authority?.client).toBe(CLIENT)
})

it('explains missing enrollment in native UI without answering the Host', async () => {
  const h = reviewHarness('plain')
  const enrollmentRequired = vi.fn()
  h.t.biometric = async () => 'enrollment-required'
  Object.assign(h.deps.ui, { enrollmentRequired })
  await expect(createExpoApprovals(h.deps).review(h.ref)).resolves.toBe('enrollment-required')
  expect(enrollmentRequired).toHaveBeenCalledOnce()
  expect(h.t.decisions).toHaveLength(0)
  expect(h.t.reopened).toHaveLength(1)
})
