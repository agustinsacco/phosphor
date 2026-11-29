import { expect, it, vi } from 'vitest'
import { createBrowserBrain } from './brain'

import { createBrowserHandlers, type BrowserHandlerPorts } from './handlers'
import type { ApprovalPort } from './ports'
import type { ExtensionUIResponse } from '@phosphor/shared/rpc'

const target = { kind: 'remote', hostId: 'fixture' } as const
const response = { type: 'extension_ui_response', id: 'dialog' } as const
const ignored = new Proxy({}, { get: () => () => undefined })

function harness() {
  const respond = vi.fn(async () => {})
  const call = vi.fn(async () => ({
    ok: true,
    data: { status: 'ok', text: 'Read', applies: 'now' },
  }))
  const send = vi.fn()
  const approvals = {
    ops: vi.fn(async () => ({
      status: 'denied' as const,
      code: 'unsupported' as const,
      text: 'Not reviewed',
    })),
    dialog: vi.fn(async () => {}),
    brain: vi.fn(async () => {}),
  } satisfies ApprovalPort
  const handlers = createBrowserHandlers({
    hosts: { connection: () => ({ snapshot: () => ({ state: 'ready', ops: true }), call, send }) },
    resources: ignored,
    lanes: { respond },
    control: ignored,
    prefs: ignored,
    drafts: ignored,
    approvals,
  } as unknown as BrowserHandlerPorts)
  return { handlers, approvals, respond, call, send }
}

it.each([
  { ...response, confirmed: true },
  { ...response, value: 'Yes' },
  { ...response, cancelled: true },
] satisfies ExtensionUIResponse[])(
  'routes the entire dialog reply to the approval port (%j)',
  async (reply) => {
    const { handlers, approvals, respond } = harness()
    await handlers['pi:extensionUiResponse']('session', reply)
    expect(approvals.dialog).toHaveBeenCalledExactlyOnceWith('session', reply)
    expect(respond).not.toHaveBeenCalled()
  },
)

it.each(['confirm.approve', 'confirm.deny'])(
  'routes %s to the approval port but leaves reads on the selected Host',
  async (op) => {
    const { handlers, approvals, call, send } = harness()
    const decision = { op, args: { confirmId: '22222222-2222-4222-8222-222222222222' } }
    await expect(handlers['ops:run'](target, decision)).resolves.toMatchObject({
      text: 'Not reviewed',
    })
    expect(approvals.ops).toHaveBeenCalledExactlyOnceWith(target, decision)
    expect(send).not.toHaveBeenCalled()
    expect(call).not.toHaveBeenCalled()
    const list = { op: 'confirm.list', args: {} }
    await handlers['ops:run'](target, list)
    expect(call).toHaveBeenCalledExactlyOnceWith('ops.run', list)
  },
)

it('routes a Brain answer to review or refuses it when the configured port has no Brain route', async () => {
  const target = { hostId: 'fixture', connectionToken: 'connection' }
  const view = {
    brain: true,
    state: 'ready' as const,
    connectionToken: target.connectionToken,
    lanes: [],
    repositories: [],
    capabilities: [],
  }
  const connection = { snapshot: () => view }
  const answerApproval = vi.fn(async () => {})
  const review = vi.fn(async () => {})
  const ports = {
    connection: () => connection,
    owner: () => 1,
    client: { invoke: vi.fn(), listApprovals: async () => [], answerApproval },
    grants: { setBrainAccess: vi.fn(), grantFor: vi.fn() },
    reconnect: vi.fn(),
  }
  const noBrain = { ...ports, approvals: {} }
  await expect(createBrowserBrain(noBrain).answer(target, 'approval', true)).rejects.toThrow(
    'unavailable',
  )
  const configured = { ...ports, approvals: { brain: review } }
  await createBrowserBrain(configured).answer(target, 'approval', false)
  expect(review).toHaveBeenCalledExactlyOnceWith(target, 'approval', false)
  expect(answerApproval).not.toHaveBeenCalled()
  await createBrowserBrain(ports).answer(target, 'approval', true)
  expect(answerApproval).toHaveBeenCalledExactlyOnceWith(target.hostId, 'approval', true)
})
