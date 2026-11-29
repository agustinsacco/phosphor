import { expect, it, vi } from 'vitest'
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
