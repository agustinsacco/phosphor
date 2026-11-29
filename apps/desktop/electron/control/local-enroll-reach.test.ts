import { expect, it, vi } from 'vitest'
import type { OpsRunResult } from '@phosphor/shared/host-protocol-ops'
import { syncLocalEnrollment } from './local-enroll'
import { reachAfterSignIn } from './local-enroll-reach'

const offer = {
  userCode: 'BCDFGHJK',
  fingerprint: '0123-4567-89ab-cdef',
  expiresAt: new Date(Date.now() + 60_000).toISOString(),
}
function ports(status: Record<string, unknown>, approved = true) {
  return {
    hostId: 'mac',
    call: vi.fn(async (method: string) => ({
      type: 'result' as const,
      id: 'ok',
      ok: true as const,
      data: method === 'machine.local' ? status : offer,
    })),
    control: {
      lookupEnrollment: vi.fn(async () => ({
        ok: true as const,
        hostname: 'my-mac',
        keyFingerprint: offer.fingerprint,
        expiresAt: offer.expiresAt,
      })),
      approveEnrollment: vi.fn(async () =>
        approved
          ? { ok: true as const, machine: { id: 'enrolled-id', keyFingerprint: offer.fingerprint } }
          : { ok: false as const, error: { code: 'conflict' } },
      ),
      machines: vi.fn(async () => ({ ok: true as const, machines: [] })),
    },
    current: () => true,
    user: 'a',
    directory: vi.fn(),
    remember: vi.fn(),
    notice: vi.fn(),
    attempt: true,
    reach: vi.fn(),
  }
}
const unenrolled = {
  machineId: 'mac',
  mode: 'local',
  enrolled: null,
  ownerLock: { standby: false },
}

it('asks the service to publish its route once, only after this sign-in approved it', async () => {
  const signedIn = ports(unenrolled)
  await syncLocalEnrollment(signedIn)
  expect(signedIn.reach).toHaveBeenCalledOnce()
  const refused = ports(unenrolled, false)
  await syncLocalEnrollment(refused)
  expect(refused.reach).not.toHaveBeenCalled()
  const already = ports({ ...unenrolled, enrolled: { hostId: 'enrolled-id' }, mode: 'enrolled' })
  await syncLocalEnrollment(already)
  expect(already.reach).not.toHaveBeenCalled()
})

const ok: OpsRunResult = { status: 'ok', text: 'Tailscale serve: ours.', applies: 'now' }
const busy: OpsRunResult = { status: 'denied', code: 'busy', text: 'Not listening yet.' }

it('retries while the service is not listening yet, then stops at the first answer', async () => {
  const run = vi
    .fn<() => Promise<OpsRunResult>>()
    .mockResolvedValueOnce(busy)
    .mockRejectedValueOnce(new Error('Not connected'))
    .mockResolvedValueOnce(ok)
  const wait = vi.fn(async () => {})
  expect(await reachAfterSignIn(run, wait)).toEqual(ok)
  expect(run).toHaveBeenCalledTimes(3)
  expect(wait).toHaveBeenCalledTimes(2)
})

it('returns a refusal at once and gives up after its attempts', async () => {
  const refused: OpsRunResult = {
    status: 'denied',
    code: 'unavailable',
    text: 'Tailscale is stopped.',
  }
  const once = vi.fn(async () => refused)
  expect(await reachAfterSignIn(once, async () => {})).toEqual(refused)
  expect(once).toHaveBeenCalledOnce()
  const always = vi.fn(async () => busy)
  expect(await reachAfterSignIn(always, async () => {}, 4)).toEqual(busy)
  expect(always).toHaveBeenCalledTimes(4)
})
