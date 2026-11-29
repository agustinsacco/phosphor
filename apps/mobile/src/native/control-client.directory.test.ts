import { randomUUID } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { machineReachRoute, machineRoute, type MachineView } from '@phosphor/shared/control-api'
import { CONTROL, fakeFetch } from './__fixtures__/auth'
import type { AccessToken } from './account'
import { createControlClient, type ControlAuth } from './control-client'

function auth(): ControlAuth {
  return {
    accessToken: vi.fn(async (): Promise<AccessToken> => ({ ok: true, token: 't1' })),
    unauthorized: vi.fn(async (): Promise<AccessToken> => ({ ok: true, token: 't2' })),
    expire: vi.fn(async () => undefined),
  }
}
const at = '2026-11-29T12:00:00.000Z'
function machine(id: string, label = 'Studio'): MachineView {
  return {
    id,
    label,
    hostname: 'studio',
    platform: 'darwin',
    arch: 'arm64',
    hostVersion: '1.0.0',
    keyFingerprint: '0a1b-2c3d-4e5f-6a7b',
    enrolledAt: at,
    lastSeenAt: at,
    state: 'running',
    readiness: null,
    lanes: null,
    endpoint: 'https://studio.tail.ts.net',
    machineReach: false,
  }
}
const client = (impl: typeof fetch, a = auth()) =>
  createControlClient({ controlUrl: CONTROL, fetch: impl, auth: a, trace: () => '0'.repeat(16) })
const body = (init: RequestInit) => JSON.parse(String(init.body)) as unknown

describe('createControlClient machine management (decisions Q6)', () => {
  it('lookup and approve enrollment send the shared request bodies', async () => {
    const id = randomUUID()
    const { impl, calls } = fakeFetch({
      [`POST ${CONTROL}/api/v1/enrollments/lookup`]: () => ({
        status: 200,
        body: {
          hostname: 'studio',
          platform: 'darwin',
          arch: 'arm64',
          hostVersion: '1.0.0',
          keyFingerprint: '0a1b-2c3d-4e5f-6a7b',
          expiresAt: at,
        },
      }),
      [`POST ${CONTROL}/api/v1/enrollments/approve`]: () => ({
        status: 200,
        body: { machine: machine(id) },
      }),
    })
    const c = client(impl)
    const looked = await c.lookupEnrollment('zblr-fphv')
    expect(looked.ok && looked.value.hostname).toBe('studio')
    const approved = await c.approveEnrollment('ZBLR-FPHV', 'Studio')
    expect(approved).toEqual({ ok: true, value: { machine: machine(id) } })
    expect(calls.map((call) => call.init.method)).toEqual(['POST', 'POST'])
    expect(body(calls[0]!.init)).toEqual({ userCode: 'ZBLRFPHV' })
    expect(body(calls[1]!.init)).toEqual({ userCode: 'ZBLRFPHV', label: 'Studio' })
  })

  it('rename and reach use PATCH and parse 200 JSON', async () => {
    const id = randomUUID()
    const { impl, calls } = fakeFetch({
      [`PATCH ${CONTROL}${machineRoute(id)}`]: () => ({
        status: 200,
        body: { machine: machine(id, 'Desk') },
      }),
      [`PATCH ${CONTROL}${machineReachRoute(id)}`]: () => ({
        status: 200,
        body: { machineReach: true },
      }),
    })
    const c = client(impl)
    expect(await c.renameMachine(id, 'Desk')).toEqual({
      ok: true,
      value: { machine: machine(id, 'Desk') },
    })
    expect(await c.setMachineReach(id, true)).toEqual({ ok: true, value: { machineReach: true } })
    expect(calls.map((call) => [call.init.method, body(call.init)])).toEqual([
      ['PATCH', { label: 'Desk' }],
      ['PATCH', { enabled: true }],
    ])
  })

  it('remove expects 204 empty', async () => {
    const id = randomUUID(),
      other = randomUUID()
    const { impl } = fakeFetch({
      [`DELETE ${CONTROL}${machineRoute(id)}`]: () => ({ status: 204 }),
      [`DELETE ${CONTROL}${machineRoute(other)}`]: () => ({ status: 200, body: {} }),
    })
    const c = client(impl)
    expect(await c.removeMachine(id)).toEqual({ ok: true, value: null })
    expect(await c.removeMachine(other)).toEqual({ ok: false, code: 'internal' })
  })

  it('local parser refusal sends nothing', async () => {
    const { impl, calls } = fakeFetch({})
    const c = client(impl)
    const refused = { ok: false, code: 'bad-request' }
    expect(await c.lookupEnrollment('')).toEqual(refused)
    expect(await c.approveEnrollment('ZBLR-FPHV', '')).toEqual(refused)
    expect(await c.renameMachine('../me', 'Desk')).toEqual(refused)
    expect(await c.renameMachine(randomUUID(), ' '.repeat(3))).toEqual(refused)
    expect(await c.setMachineReach('../me', true)).toEqual(refused)
    expect(await c.setMachineReach(randomUUID(), 'yes' as unknown as boolean)).toEqual(refused)
    expect(await c.removeMachine('../me')).toEqual(refused)
    expect(calls).toEqual([])
  })

  it('a 401 retries once then signs out; an old Control 404 on reach is not-found', async () => {
    const id = randomUUID()
    const { impl, calls } = fakeFetch({
      [`PATCH ${CONTROL}${machineRoute(id)}`]: () => ({ status: 401 }),
      [`PATCH ${CONTROL}${machineReachRoute(id)}`]: () => ({
        status: 404,
        body: { error: { code: 'not-found' } },
      }),
    })
    const a = auth()
    const c = client(impl, a)
    expect(await c.renameMachine(id, 'Desk')).toEqual({ ok: false, code: 'signed-out' })
    expect(calls).toHaveLength(2)
    expect(a.expire).toHaveBeenCalledTimes(1)
    expect(await c.setMachineReach(id, false)).toEqual({ ok: false, code: 'not-found' })
  })
})
