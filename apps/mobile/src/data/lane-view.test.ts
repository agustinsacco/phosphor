import { expect, it, vi } from 'vitest'
import type { LaneFrame } from '@phosphor/host-client/connection'
import type { ConfirmInfo } from '@phosphor/shared/ops'
import type { ExtensionUIRequest } from '@phosphor/shared/rpc'
import type { MobileConnection } from './host-transport'
import { MobileLaneStream } from './lane-view'

const NOW = 1_000_000
const plain = (timeout?: number): ExtensionUIRequest => ({
  type: 'extension_ui_request',
  id: 'plain',
  method: 'confirm',
  title: 'Continue?',
  message: 'Scripted question',
  ...(timeout === undefined ? {} : { timeout }),
})
const bound: ExtensionUIRequest = {
  type: 'extension_ui_request',
  id: 'bound',
  method: 'confirm',
  title: 'Phosphor: Stop',
  message: 'Stop this lane',
  timeout: 5_000,
}
const review = (change: Partial<ConfirmInfo> = {}): ConfirmInfo => ({
  confirmId: '22222222-2222-4222-8222-222222222222',
  dialogId: 'bound',
  op: 'lane.stop',
  digest: 'a'.repeat(64),
  title: 'Phosphor: Stop',
  message: 'Stop this lane',
  items: [{ hostId: null, op: 'lane.stop', ids: ['lane'], labels: ['Lane'] }],
  expiresAt: NOW + 90_000,
  state: 'pending',
  origin: { kind: 'machine', label: 'Studio' },
  ...change,
})

function open(inspect: (args: { dialogId: string }) => Promise<ConfirmInfo>) {
  let listener: (frame: LaneFrame) => void = () => {}
  const connection = {
    snapshot: () => ({ state: 'ready', capabilities: ['sessions.read'], lanes: [{ laneId: 'l' }] }),
    incarnation: () => ({ generation: 1 }),
    watchLane: (_laneId: string, fn: (frame: LaneFrame) => void) => {
      listener = fn
      return () => {}
    },
  } as unknown as MobileConnection
  const stream = new MobileLaneStream(
    'h',
    'l',
    () => NOW,
    () => {},
    (_hostId, args) => inspect(args),
  )
  stream.reconcile(connection)
  const snapshot = (dialogs: ExtensionUIRequest[]) =>
    listener({
      type: 'snapshot',
      snapshot: { messages: [], state: null, pending: [], ui: [], dialogs },
    } as unknown as LaneFrame)
  const live = (request: ExtensionUIRequest) =>
    listener({
      type: 'event',
      event: { kind: 'pi', push: { kind: 'extension-ui', request } },
    } as unknown as LaneFrame)
  return { stream, snapshot, live }
}
const unread = () => Promise.reject(new Error('unused'))

it('characterize: a timed plain dialog restored from a snapshot is never actionable', () => {
  const t = open(unread)
  t.snapshot([plain(5_000)])
  expect(t.stream.view().approvals).toEqual([])
  expect(t.stream.view().approvalError).toBe('Timed dialog has no verifiable deadline.')
})

it('characterize: a live timed plain dialog expires its timeout after arrival', () => {
  const t = open(unread)
  t.snapshot([])
  t.live(plain(5_000))
  expect(t.stream.view().approvals).toEqual([
    { request: plain(5_000), expiresAt: NOW + 5_000, review: null },
  ])
})

it('characterize: an untimed plain dialog has no deadline, live or restored', () => {
  const t = open(unread)
  t.snapshot([plain()])
  expect(t.stream.view().approvals).toEqual([{ request: plain(), expiresAt: null, review: null }])
})

it('characterize: a bound dialog shows only once confirm.info matches, at its absolute deadline', async () => {
  const inspect = vi.fn(async () => review())
  const t = open(inspect)
  t.snapshot([bound])
  expect(t.stream.view().approvals).toEqual([])
  await vi.waitFor(() => expect(t.stream.view().approvals).toHaveLength(1))
  expect(inspect).toHaveBeenCalledExactlyOnceWith({ dialogId: 'bound' })
  expect(t.stream.view().approvals).toEqual([
    { request: { ...bound, timeout: undefined }, expiresAt: NOW + 90_000, review: review() },
  ])
})

it.each([
  ['state', { state: 'approved' }],
  ['expiry', { expiresAt: NOW }],
  ['title', { title: 'Phosphor: Delete' }],
  ['message', { message: 'Delete this lane' }],
  ['dialog id', { dialogId: 'other' }],
] as const)(
  'characterize: a bound dialog whose confirm.info differs in %s is dropped',
  async (_, change) => {
    const t = open(async () => review(change))
    t.snapshot([])
    t.live(bound)
    await vi.waitFor(() =>
      expect(t.stream.view().approvalError).toBe('Approval could not be verified.'),
    )
    expect(t.stream.view().approvals).toEqual([])
    expect(t.stream.view().projection?.dialogs).toEqual([])
  },
)
