import { describe, expect, it, vi } from 'vitest'
import type { PhosphorApi } from '@phosphor/shared/ipc'
import { deferred } from './__fixtures__/broker'
import { createInvokeRouter } from './router'
import type { BrokerPhase } from './state'

describe('createInvokeRouter', () => {
  it('an invoke held by the vault restore is not sent once its call is no longer live', async () => {
    let phase: BrokerPhase = 'restoring'
    const restore = deferred<void>()
    const call = vi.fn(async () => ({}))
    const api = { invoke: call } as unknown as PhosphorApi
    const invoke = createInvokeRouter({
      phase: () => phase,
      active: () => true,
      restored: () => restore.promise,
      api: () => api,
      opsGuard: { admitInvoke: () => ({ ok: true }) },
      cancelSignIn: () => {},
      device: null,
    })
    let live = true
    const dispatched = vi.fn()
    const pending = invoke('hosts:snapshot', [], dispatched, () => live)
    live = false
    phase = 'ready'
    restore.resolve()
    expect(await pending).toMatchObject({ status: 'not-sent' })
    expect(dispatched).not.toHaveBeenCalled()
    expect(call).not.toHaveBeenCalled()
  })
})
