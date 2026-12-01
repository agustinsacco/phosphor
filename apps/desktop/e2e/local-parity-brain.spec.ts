import { expect } from '@playwright/test'
import { appendFile } from 'node:fs/promises'
import { basename } from 'node:path'
import { test, laneRow, serviceView, savedTitle } from './fixtures/local-parity'

/*
 * This Mac's lanes run on its service, but Desktop still owns This Mac's Brain: a service lane's
 * menu queues its saved transcript in Desktop's Brain.
 */
test.use({ parityBrain: true })

test("queue a service lane for knowledge extraction in Desktop's Brain", async ({
  parity: { page, daemon, transcript },
}) => {
  // Brain reads a lane with its own model; pi records one in every prompted lane's transcript.
  await appendFile(
    transcript,
    JSON.stringify({
      type: 'model_change',
      id: 'reader-model',
      parentId: 'saved-card',
      timestamp: '2026-09-01T00:00:05Z',
      provider: 'fake',
      modelId: 'fake-model',
    }) + '\n',
  )
  const [saved] = (await serviceView(page, daemon))!.lanes
  const row = laneRow(page, daemon, saved!.laneId)
  await expect(row).toBeVisible()

  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('button', { name: /^Brain(?: \d+ waiting)?$/ }).click()
  const brain = page.getByRole('switch', { name: 'Brain', exact: true })
  await brain.click()
  await expect(brain).toBeChecked()
  await expect(page.getByText('EmbeddingGemma is ready.', { exact: false })).toBeVisible()
  await page.keyboard.press('Escape')

  await row.click({ button: 'right' })
  const menu = page.getByTestId('context-menu')
  await expect(menu.getByRole('button', { name: 'Never let Brain read this lane' })).toBeVisible()
  await menu.getByRole('button', { name: 'Queue for knowledge extraction', exact: true }).click()
  const job = async () =>
    (await page.evaluate(() => window.phosphor.invoke('brain:status'))).jobs.find(
      (j) => basename(j.sessionPath) === basename(transcript),
    )
  // The row's title is the service's (none here); Brain's job takes the transcript's own.
  await expect.poll(async () => (await job())?.title).toBe(savedTitle)
})
