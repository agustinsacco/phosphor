import { vi } from 'vitest'
import type { ConfirmInfo } from '@phosphor/shared/ops'
import type { ExtensionUIRequest } from '@phosphor/shared/rpc'
import type { ApprovalResult } from '../../approval'
import type { ExpoApprovalDeps, HostConnection, ReviewAnswer, ReviewAuthority } from '../session'

export const HOST = '33333333-3333-4333-8333-333333333333'
export const LANE = '11111111-2222-4333-8444-555555555555'
export const CLIENT = '22222222-2222-4222-8222-222222222222'
export const CONFIRM = '44444444-4444-4444-8444-444444444444'
export const HANDLE = 'remote-0123456789abcdef'

export type Kind = 'machine' | 'bound' | 'plain'

export const boundDialog = (): Extract<ExtensionUIRequest, { method: 'confirm' }> => ({
  type: 'extension_ui_request',
  id: 'bound',
  method: 'confirm',
  title: 'Phosphor: Stop',
  message: 'Stop this lane',
})
export const plainDialog = (timeout = 60_000): ExtensionUIRequest => ({
  type: 'extension_ui_request',
  id: 'plain',
  method: 'confirm',
  title: 'Continue?',
  message: 'Scripted question',
  timeout,
})

export function confirmRecord(kind: Kind, change: Partial<ConfirmInfo> = {}): ConfirmInfo {
  return {
    confirmId: CONFIRM,
    op: 'lane.stop',
    digest: 'a'.repeat(64),
    title: 'Phosphor: Stop',
    message: 'Stop this lane',
    items: [{ hostId: null, op: 'lane.stop', ids: ['lane'], labels: ['Lane'] }],
    expiresAt: Date.now() + 60_000,
    state: 'pending',
    origin: { kind: 'machine', label: 'Studio' },
    ...(kind === 'bound' ? { dialogId: 'bound' } : {}),
    ...change,
  }
}

const ok = (data: unknown) => ({ status: 'ok', text: '', applies: 'now', data })

function world(kind: Kind) {
  return {
    kind,
    generation: 1,
    ready: true,
    record: confirmRecord(kind),
    /** Records `confirm.info` returns after the first read. */
    later: [] as ConfirmInfo[],
    reads: 0,
    decisions: [] as unknown[],
    authority: {
      owner: 'owner',
      client: CLIENT,
      document: 'doc',
      epoch: 3,
    } as ReviewAuthority | null,
    dialog: {
      request: kind === 'plain' ? plainDialog() : boundDialog(),
      restored: false,
      receivedAt: Date.now(),
      fence: 7,
      controller: CLIENT as string | null,
    },
    dialogOpen: true,
    answer: (): Promise<ReviewAnswer> => Promise.resolve('approve'),
    biometric: (): Promise<ApprovalResult> => Promise.resolve('approved'),
    sheets: [] as { title: string; message: string; approvable: boolean }[],
    reopened: [] as unknown[],
  }
}

function fakeConnection(t: ReturnType<typeof world>) {
  return {
    snapshot: () => ({
      state: t.ready ? 'ready' : 'connecting',
      ops: true,
      capabilities: ['sessions.read', 'sessions.control'],
      lanes: [],
    }),
    incarnation: () => ({ generation: t.generation, runtimeEpoch: 'e' }),
    call: vi.fn(async () => {
      const record = t.reads++ === 0 ? t.record : (t.later.shift() ?? t.record)
      return { ok: true, data: ok(record) }
    }),
    send: vi.fn(async (op: { op: string }, ...rest: unknown[]) => {
      t.decisions.push([op, ...rest])
      const state = op.op === 'confirm.approve' ? 'approved' : 'denied'
      return { requestId: 'r', status: 'done', data: ok({ ...t.record, state }) }
    }),
  } as unknown as HostConnection
}

/** A fake Host session, lane projection, biometric and native sheet around one ask. */
export function reviewHarness(kind: Kind) {
  const t = world(kind)
  const connection = fakeConnection(t)
  let current: HostConnection | undefined = connection
  const pending = () =>
    t.dialogOpen
      ? { ...t.dialog, handle: HANDLE, hostId: HOST, laneId: LANE, connection: current! }
      : undefined
  const lanes = {
    list: () => [{ sessionId: HANDLE, target: { kind: 'remote', hostId: HOST }, laneId: LANE }],
    pendingDialog: (_w: number, hostId: string, laneId: string, dialogId: string) =>
      hostId === HOST && laneId === LANE && dialogId === t.dialog.request.id
        ? pending()
        : undefined,
    respond: vi.fn(async (...args: unknown[]) => {
      t.decisions.push(args)
    }),
  }
  const deps: ExpoApprovalDeps = {
    connection: (hostId) => (hostId === HOST ? current : undefined),
    lanes: () => lanes as unknown as ReturnType<ExpoApprovalDeps['lanes']>,
    gate: { confirm: () => t.biometric() },
    ui: {
      ask: (sheet) => {
        t.sheets.push(sheet)
        return t.answer()
      },
    },
    authority: () => t.authority,
    now: Date.now,
    reopen: (handle, request) => t.reopened.push([handle, request]),
  }
  const ref =
    kind === 'machine'
      ? { hostId: HOST, confirmId: CONFIRM }
      : { hostId: HOST, laneId: LANE, dialogId: t.dialog.request.id }
  return {
    t,
    deps,
    ref,
    lanes,
    connection,
    replaceConnection: () => {
      current = { ...connection } as HostConnection
    },
  }
}
