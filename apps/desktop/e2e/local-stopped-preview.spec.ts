import { expect } from '@playwright/test'
import { appendFile } from 'node:fs/promises'
import { openStore } from '../../host/src/lanes/store'
import { laneRow, serviceView, test } from './fixtures/local-parity'

test('opens both pickers without sending a prompt after a local service update', async ({
  parity: { page, daemon, transcript },
}) => {
  const [lane] = (await serviceView(page, daemon))!.lanes
  // Recreate the disk state left by an update drain, in the stopped fixture service only.
  await daemon.stop()
  const store = await openStore(daemon.roots.stateDir, process.getuid?.())
  try {
    store.pauses.record([{ laneId: lane!.laneId, was: 'idle', pausedAt: Date.now() }])
  } finally {
    store.close()
  }
  await appendFile(
    transcript,
    JSON.stringify({
      type: 'model_change',
      id: 'reasoner',
      parentId: 'saved-card',
      timestamp: new Date().toISOString(),
      provider: 'anthropic',
      modelId: 'host-reasoner',
    }) + '\n',
  )
  await daemon.restart()
  await expect
    .poll(async () => (await serviceView(page, daemon))?.lanes[0]?.activity)
    .toBe('stopped')
  await laneRow(page, daemon, lane!.laneId).click()
  await page.getByTestId('model-chip').click()
  await expect(page.getByTestId('model-list')).toBeVisible()
  await page.keyboard.press('Escape')
  await page.getByTestId('thinking-chip').click()
  await expect(page.getByText('Medium', { exact: true })).toBeVisible()
})

test('keeps an oversized service lane open after warm-on-open starts pi', async ({
  parity: { page, daemon, transcript },
}) => {
  // A real pi entry, too large for either the stopped or the live frame.
  await appendFile(
    transcript,
    JSON.stringify({
      type: 'message',
      id: 'large',
      parentId: 'saved-card',
      message: { role: 'user', content: 'x'.repeat(17 * 1024 * 1024) },
    }) + '\n',
  )
  const [lane] = (await serviceView(page, daemon))!.lanes
  expect(lane!.activity).toBe('stopped')
  const row = laneRow(page, daemon, lane!.laneId)
  await row.click()
  await expect.poll(async () => (await serviceView(page, daemon))!.lanes[0]?.activity).toBe('idle')
  await expect(row).toHaveAttribute('aria-current', 'page')
  await expect(
    page.getByText('This conversation is too large to preview.', { exact: true }),
  ).toBeVisible()
  await expect(page.getByText('Describe a task to begin')).toHaveCount(0)

  await expect(page.getByText('Could not open the remote lane.', { exact: true })).toHaveCount(0)
  await expect(page.getByText('pi crashed', { exact: true })).toHaveCount(0)
})
