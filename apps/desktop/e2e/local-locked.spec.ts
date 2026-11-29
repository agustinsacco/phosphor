import { expect } from '@playwright/test'
import { committed, status, test } from './fixtures/migration-app'

// The packaged builds' locked policy, opted into by the gated e2e hook: This Mac never runs
// in-app lanes. A service already in standby moves This Mac in the same launch's gate.
const LOCKED = { PHOSPHOR_E2E_LOCKED_POLICY: '1' }

test('locked: a service already in standby moves This Mac in the same launch', async ({
  migration: m,
}) => {
  const page = await m.start(LOCKED)
  await committed(page)
  expect((await m.journal()).state).toBe('committed')
})

test('locked: an unreachable service locks This Mac, counts its lanes and runs none in-app; the next launch moves it', async ({
  migration: m,
}) => {
  await m.daemon.stop()
  const down = await m.start(LOCKED)
  await expect
    .poll(() => status(down))
    .toMatchObject({ mode: 'daemon', service: 'down', blocked: { reason: 'setup' } })
  const locked = await status(down)
  expect(locked.blocked?.waitingLanes).toBeGreaterThan(0)
  await expect(down.getByTestId('session-row')).toHaveCount(0)
  const retry = await down.evaluate(() =>
    window.phosphor.invoke('app:localMachineAction', 'retry-migration'),
  )
  expect(retry.ok).toBe(true)
  await m.close()
  await m.daemon.restart()
  await committed(await m.start(LOCKED))
})
