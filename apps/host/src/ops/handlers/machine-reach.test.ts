import { expect, it, vi } from 'vitest'
import { OP_CATALOG, OP_GAPS } from '@phosphor/shared/ops-catalog'
import { OpRefusal } from '@phosphor/session-runtime/ops/builtins'
import { domainHandlers, type DaemonHandlerDeps } from './index'

const base = { shellEnvironment: null, log: () => {} } as unknown as DaemonHandlerDeps
const ctx = { principal: { kind: 'surface', clientId: 'settings' } } as never

it('declares machine.reach as an exposure change agents must ask a person for', () => {
  expect(OP_CATALOG.find((spec) => spec.name === 'machine.reach')).toMatchObject({
    tier: 'destructive',
    requires: { configure: true },
  })
  expect(OP_GAPS.desktop['machine.reach']).toBeDefined()
})

it('runs the Host’s own enable and reports the route and endpoint', async () => {
  const reach = vi.fn(async () => ({
    exitCode: 0,
    message: 'Tailscale serve: ours.',
    state: 'ours' as const,
    endpoint: 'https://bee.tail123.ts.net:47615',
  }))
  const handlers = domainHandlers({ ...base, reach })
  expect(await handlers['machine.reach']!({}, ctx)).toMatchObject({
    text: 'Tailscale serve: ours.',
    data: { state: 'ours', endpoint: 'https://bee.tail123.ts.net:47615' },
  })
  expect(reach).toHaveBeenCalledOnce()
})

it('refuses with the enable’s own reason when Tailscale cannot publish the route', async () => {
  const handlers = domainHandlers({
    ...base,
    reach: async () => ({
      exitCode: 69,
      message: 'Tailscale is stopped.',
      state: 'absent' as const,
      endpoint: null,
    }),
  })
  const refused = await handlers['machine.reach']!({}, ctx).catch((error: unknown) => error)
  expect(refused).toBeInstanceOf(OpRefusal)
  expect(refused).toMatchObject({ code: 'unavailable', message: 'Tailscale is stopped.' })
})

it('is unsupported on a Host that does not manage its own route', async () => {
  const refused = await domainHandlers(base)['machine.reach']!({}, ctx).catch(
    (error: unknown) => error,
  )
  expect(refused).toMatchObject({ code: 'unsupported' })
})

it('asks to retry with busy while the listener is not bound yet', async () => {
  const handlers = domainHandlers({
    ...base,
    reach: async () => ({
      exitCode: 69,
      message: 'Not listening yet.',
      state: 'unknown' as const,
      endpoint: null,
      retry: true,
    }),
  })
  const refused = await handlers['machine.reach']!({}, ctx).catch((error: unknown) => error)
  expect(refused).toMatchObject({ code: 'busy' })
})
