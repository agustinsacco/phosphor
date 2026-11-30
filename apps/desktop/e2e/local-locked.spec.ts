import { expect, type Page } from '@playwright/test'
import { committed, status, test } from './fixtures/migration-app'
import { LOCAL_MACHINE_NAME } from './fixtures/local-machine'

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

const READ_ONLY = 'Answer the merge question in Settings → Advanced first.'

async function advanced(page: Page) {
  await page
    .getByTestId('account-footer')
    .getByRole('button', { name: 'Settings', exact: true })
    .click()
  const settings = page.getByRole('dialog', { name: 'Settings', exact: true })
  await settings
    .getByRole('navigation', { name: 'Settings sections' })
    .getByRole('button', { name: 'Advanced', exact: true })
    .click()
  return settings
}

test.describe('locked, with a service that already runs lanes', () => {
  test.use({ serviceStandby: false })

  test('consent pending: read-only in-app, no pi, start disabled; Continue setup asks the service to stand by', async ({
    migration: m,
  }) => {
    const page = await m.start(LOCKED)
    await expect
      .poll(() => status(page))
      .toMatchObject({
        mode: 'in-app',
        migration: 'consent-needed',
        notice: 'other-daemon',
        readOnly: true,
      })
    // The world remembers a last session: it is not resumed, and no lane can start.
    const start = page.locator('.start-composer')
    await expect(start.locator('textarea')).toBeDisabled()
    await expect(start.getByText(READ_ONLY, { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'New lane', exact: true })).toBeDisabled()
    await expect(page.getByTestId('workspace-group-new-session').first()).toBeDisabled()
    const refused = await page.evaluate(
      (workspacePath) =>
        window.phosphor.invoke('pi:createSession', { workspacePath }).then(
          () => 'started',
          (error: unknown) => String(error),
        ),
      m.world.repository,
    )
    expect(refused).toContain(READ_ONLY)
    expect(await page.evaluate(() => window.phosphor.invoke('pi:listLiveSessions'))).toEqual([])

    const settings = await advanced(page)
    await settings.getByRole('button', { name: 'Continue setup', exact: true }).click()
    await expect(
      settings.getByText(
        `Restart Phosphor to move ${LOCAL_MACHINE_NAME}’s lanes to the Phosphor service.`,
      ),
    ).toBeVisible()
    expect(await m.journal()).toMatchObject({ state: 'consented', merge: true })
    expect(await page.evaluate(() => window.phosphor.invoke('pi:listLiveSessions'))).toEqual([])
  })
})
