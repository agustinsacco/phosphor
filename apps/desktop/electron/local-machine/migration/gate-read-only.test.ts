import { expect, it, vi } from 'vitest'
import type { LocalMachineStatus } from '@phosphor/shared/ipc'
import { fakeService } from './__fixtures__/fake-service'
import { ACCESS } from './__fixtures__/gate-world'
import type { OwnerChannel } from './owner-channel'
import { readOnlyStatus, type LockHolder } from './gate-read-only'

/** Continue setup needs proof: Desktop's own service says it holds the owner lock itself. */

const NEXT: LocalMachineStatus = {
  mode: 'in-app',
  migration: 'consent-needed',
  notice: 'other-daemon',
}
const READ_ONLY = { ...NEXT, readOnly: true }
const holder = async () => ({ pid: 4242, program: 'phosphor run' })
const named = { ...READ_ONLY, otherService: { pid: 4242, role: 'phosphor run' } }
const quitting = new AbortController().signal

function status(
  openChannel: () => Promise<OwnerChannel | null>,
  lockHolder: () => Promise<LockHolder | null> = holder,
) {
  return readOnlyStatus(
    { access: ACCESS, openChannel, lockHolder, ownershipRetryMs: 1 },
    quitting,
    NEXT,
  )
}

it('offers Continue setup only when Desktop’s service proves it holds the lock', async () => {
  const owning = fakeService({ standby: false })
  expect(await status(async () => owning.channel)).toEqual(READ_ONLY)
})

it('a daemon role in the lock is not proof: a standby or starting service names the holder', async () => {
  const standby = fakeService({ standby: true })
  const starting: OwnerChannel = {
    ...standby.channel,
    call: (async (method: string, params: unknown) => {
      if (method === 'machine.local')
        return {
          ...(await standby.channel.call('machine.local', undefined)),
          ownerLock: { held: true, holder: 'daemon', pid: 4242, standby: false },
        }
      return standby.channel.call(method as 'owner.index', params as never)
    }) as OwnerChannel['call'],
  }
  expect(await status(async () => standby.channel)).toEqual(named)
  expect(await status(async () => starting)).toEqual(named)
})

it('says only “another service” when the lock record cannot be read', async () => {
  const standby = fakeService({ standby: true })
  const other = { ...READ_ONLY, otherService: {} }
  expect(
    await status(
      async () => standby.channel,
      async () => null,
    ),
  ).toEqual(other)
  expect(
    await status(
      async () => standby.channel,
      () => Promise.reject(new Error('EIO')),
    ),
  ).toEqual(other)
})

it('retries a dropped probe three times before deciding', async () => {
  const owning = fakeService({ standby: false })
  let drops = 3
  const open = vi.fn(async () => {
    if (drops-- > 0) owning.kill()
    else owning.revive()
    return owning.channel
  })
  expect(await status(open)).toEqual(READ_ONLY)
  expect(open).toHaveBeenCalledTimes(4)
  const never = vi.fn(async () => null)
  expect(await status(never)).toEqual(named)
  expect(never).toHaveBeenCalledTimes(4)
})

it('decides within its budget when the service never answers, and closes a late channel', async () => {
  const owning = fakeService({ standby: false })
  const close = vi.fn()
  let openLate: (channel: OwnerChannel) => void = () => {}
  const hanging = () =>
    new Promise<OwnerChannel | null>((resolve) => {
      openLate = resolve
    })
  const started = Date.now()
  const found = await readOnlyStatus(
    {
      access: ACCESS,
      openChannel: hanging,
      lockHolder: holder,
      ownershipRetryMs: 1,
      ownershipBudgetMs: 50,
    },
    quitting,
    NEXT,
  )
  expect(found).toEqual(named)
  expect(Date.now() - started).toBeLessThan(1_000)
  openLate({ ...owning.channel, close })
  await vi.waitFor(() => expect(close).toHaveBeenCalled())
})
