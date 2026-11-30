import { vi } from 'vitest'
import type { ConfirmInfo } from '@phosphor/shared/ops'
import type { ExtensionUIRequest } from '@phosphor/shared/rpc'
import type { ApprovalResult } from '../../approval'
import type {
  ExpoApprovalDeps,
  HostConnection,
  ReviewAnswer,
  ReviewAuthority,
  ReviewSheet,
} from '../session'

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

/** Picks a sheet choice by tone (`approve` takes the first that is not a deny) or label. */
export const choose =
  (target: string) =>
  async (sheet: ReviewSheet): Promise<ReviewAnswer> =>
    sheet.choices.findIndex((c) =>
      target === 'approve'
        ? c.tone !== 'deny'
        : target === 'deny'
          ? c.tone === 'deny'
          : c.label === target,
    )

type Dialog = {
  request: ExtensionUIRequest
  expires?: number
  ageUnknown?: true
  fence: number
  controller: string | null
}

function world(kind: Kind) {
  const request = kind === 'plain' ? plainDialog() : boundDialog()
  return {
    kind,
    generation: 1,
    ready: true,
    record: confirmRecord(kind),
    /** Records `confirm.info` returns after the first read. */
    later: [] as ConfirmInfo[],
    reads: 0,
    decisions: [] as unknown[],
    /** The Host's answer to a machine decision; `unknown` is a lost receipt. */
    receipt: 'done' as 'done' | 'unknown',
    /** Thrown by the lane send after it reached the wire. */
    respondError: undefined as unknown,
    authority: {
      owner: 'owner',
      client: CLIENT,
      document: 'doc',
      epoch: 3,
    } as ReviewAuthority | null,
    dialog: {
      request,
      expires: 'timeout' in request && request.timeout ? Date.now() + request.timeout : undefined,
      fence: 7,
      controller: CLIENT,
    } as Dialog,
    dialogOpen: true,
    answer: choose('approve'),
    biometric: (): Promise<ApprovalResult> => Promise.resolve('approved'),
    biometrics: 0,
    sheets: [] as ReviewSheet[],
    /** False: the sheet cannot be closed from code, like a system alert. */
    dismissable: true,
    dismissed: 0,
    reopened: [] as unknown[],
    /** Why each `changed` outcome was reached (`diagnose`). */
    diagnoses: [] as string[],
    decided: 0,
    /** Runs right after a decision reaches the Host. */
    afterSend: () => {},
  }
}
type World = ReturnType<typeof world>

function fakeConnection(t: World) {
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
      t.afterSend()
      if (t.receipt === 'unknown') return { requestId: 'r', status: 'unknown' }
      const state = op.op === 'confirm.approve' ? 'approved' : 'denied'
      return { requestId: 'r', status: 'done', data: ok({ ...t.record, state }) }
    }),
  } as unknown as HostConnection
}

/** The sheet: records each ask and holds it open until answered or dismissed. */
function sheetUi(t: World): ExpoApprovalDeps['ui'] {
  let close: ((answer: ReviewAnswer) => void) | undefined
  return {
    ask(sheet) {
      t.sheets.push(sheet)
      return new Promise<ReviewAnswer>((resolve) => {
        close = resolve
        t.answer(sheet).then(resolve, () => resolve('cancel'))
      })
    },
    dismiss() {
      if (!t.dismissable) return
      t.dismissed++
      close?.('cancel')
    },
  }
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
    pendingDialog: (_w: number, hostId: string, laneId: string, dialogId: string) =>
      hostId === HOST && laneId === LANE && dialogId === t.dialog.request.id
        ? pending()
        : undefined,
    handleDialog: (_w: number, handle: string, dialogId: string) =>
      handle === HANDLE && dialogId === t.dialog.request.id ? pending() : undefined,
    respond: vi.fn(async (...args: unknown[]) => {
      t.decisions.push(args)
      t.afterSend()
      if (t.respondError) throw t.respondError
    }),
  }
  const deps: ExpoApprovalDeps = {
    connection: (hostId) => (hostId === HOST ? current : undefined),
    lanes: () => lanes as unknown as ReturnType<ExpoApprovalDeps['lanes']>,
    gate: {
      confirm: () => {
        t.biometrics++
        return t.biometric()
      },
    },
    ui: sheetUi(t),
    authority: () => t.authority,
    now: Date.now,
    decided: () => t.decided++,
    reopen: (handle, request) => t.reopened.push([handle, request]),
    diagnose: (reason) => t.diagnoses.push(reason),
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
