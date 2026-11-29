import { expect, it } from 'vitest'
import { createConfirmStore } from '@phosphor/session-runtime/ops/confirm'
import type { ExtensionUIRequest, ExtensionUIResponse } from '@phosphor/shared/rpc'
import { createExpoApprovals } from './review'
import type { ExpoApprovalDeps } from './session'

// The Host's real confirmation store behind the lane: a bound confirm's record settles on the
// first surface answer that is not `confirmed: true`, so a realm cancel would be a Host deny.

const HOST = '33333333-3333-4333-8333-333333333333'
const LANE = '11111111-2222-4333-8444-555555555555'
const HANDLE = 'remote-0123456789abcdef'
const surface = { kind: 'surface', clientId: 'c1', label: 'Phone', via: 'owner' } as const

function hostWith(request: ExtensionUIRequest) {
  const store = createConfirmStore()
  const asked = store.create({
    creator: {
      kind: 'agent',
      laneRef: 'local/session:s1',
      sessionId: 's1',
      unattended: false,
      lineage: 0,
    },
    origin: { kind: 'agent', label: 'Fix tests' },
    op: 'lane.stop',
    summary: 'Stop',
    args: { ref: 'x' },
    targets: [{ hostId: null, op: 'lane.stop', ids: ['x'], labels: ['X'] }],
  })
  if (!('status' in asked)) throw new Error(asked.text)
  const dialog =
    request.method === 'confirm'
      ? { ...request, title: asked.title, message: asked.message }
      : request
  store.confirmSeen('s1', dialog as { id: string; title: string; message: string })
  const answers: ExtensionUIResponse[] = []
  const pending = {
    request: dialog,
    handle: HANDLE,
    hostId: HOST,
    laneId: LANE,
    fence: 1,
    controller: 'c1',
  }
  const lanes = {
    list: () => [{ sessionId: HANDLE, target: { kind: 'remote', hostId: HOST }, laneId: LANE }],
    pendingDialog: () => pending,
    handleDialog: () => pending,
    respond: async (_w: number, _handle: string, response: ExtensionUIResponse) => {
      answers.push(response)
      store.surfaceAnswered('s1', response, { origin: 'surface' })
    },
  }
  const deps = {
    connection: () => undefined,
    lanes: () => lanes,
    gate: { confirm: async () => 'approved' },
    ui: { ask: async () => 'cancel' },
    authority: () => null,
    now: Date.now,
  } as unknown as ExpoApprovalDeps
  const record = () => {
    const r = store.info(surface, { confirmId: asked.confirmId })
    return r.ok ? r.info.state : r.code
  }
  return { approvals: createExpoApprovals(deps), answers, record, id: dialog.id }
}

it('a realm cancel of a Host-bound confirm leaves the real record pending', async () => {
  const h = hostWith({
    type: 'extension_ui_request',
    id: 'bound',
    method: 'confirm',
    title: '',
    message: '',
  })
  await h.approvals
    .dialog(HANDLE, { type: 'extension_ui_response', id: h.id, cancelled: true })
    .catch(() => {})
  expect(h.answers).toEqual([])
  expect(h.record()).toBe('pending')
})

it('a realm answer to a select whose wording the heuristic misses never reaches the lane', async () => {
  const h = hostWith({
    type: 'extension_ui_request',
    id: 'gate',
    method: 'select',
    title: 'Run the migration against production?',
    options: ['Proceed', 'Keep editing'],
  })
  for (const response of [
    { type: 'extension_ui_response', id: 'gate', value: 'Proceed' },
    { type: 'extension_ui_response', id: 'gate', cancelled: true },
  ] as const)
    await h.approvals.dialog(HANDLE, response).catch(() => {})
  expect(h.answers).toEqual([])
})
