import { expect, test, type Page } from '@playwright/test'
import { resolve } from 'node:path'

/*
 * The phone's lane chat at two phone sizes with touch: tools, a failing tool, Claude Code
 * markers, a finished and a running delegation, Markdown with a table, and the composer.
 * With REALM_UX_SHOTS set, each state is also saved as `<REALM_UX_PREFIX>-<state>-<size>.png`.
 */
const SIZES = {
  webkit: { width: 390, height: 844 },
  chromium: { width: 412, height: 915 },
} as const

test.use({
  viewport: async ({ browserName }, use) => use(SIZES[browserName as keyof typeof SIZES]),
  hasTouch: true,
  isMobile: async ({ browserName }, use) => use(browserName === 'chromium'),
})

async function shot(page: Page, state: string, browserName: string) {
  const dir = process.env.REALM_UX_SHOTS
  if (!dir) return
  const { width, height } = SIZES[browserName as keyof typeof SIZES]
  const name = `${process.env.REALM_UX_PREFIX ?? 'shot'}-${state}-${width}x${height}-${browserName}.png`
  await page.screenshot({ path: resolve(dir, name) })
}

async function openScriptedLane(page: Page) {
  await page.goto('/lanes')
  await page
    .getByRole('button', { name: /^Seeded lane/ })
    .first()
    .click()
  await expect(page.getByText('Scripted reply').first()).toBeVisible()
  const take = page.getByRole('button', { name: 'Take control', exact: true })
  if (await take.isVisible()) await take.click()
  await expect(page.getByRole('textbox', { name: 'Chat message', exact: true })).toBeVisible()
  await page.evaluate(() => window.fakeBroker.script('settled'))
  await expect(page.getByText('I fixed the first one')).toBeVisible()
}

test('the lane chat at phone size: tools, Markdown, agents and the composer', async ({
  page,
  browserName,
}) => {
  await openScriptedLane(page)
  await page.waitForTimeout(400)
  await shot(page, 'tail', browserName)

  await page.getByText('Audit the auth refresh path').scrollIntoViewIfNeeded()
  await page
    .getByText('Audit the auth refresh path')
    .evaluate((el) => el.scrollIntoView({ block: 'start' }))
  await page.waitForTimeout(400)
  await shot(page, 'tools', browserName)

  const group = page.getByTestId('activity-summary').first()
  await group.click()
  await expect(group).toHaveAttribute('aria-expanded', 'true')
  await page.waitForTimeout(400)
  await shot(page, 'tools-open', browserName)

  await page.getByRole('button', { name: /npm test -- auth/ }).click()
  await expect(page.getByText('refreshes an expired token').first()).toBeVisible()
  await page.waitForTimeout(400)
  await shot(page, 'tool-detail', browserName)

  if (process.env.REALM_UX_PREFIX !== 'before') {
    await page.getByRole('button', { name: 'Composer options' }).click()
    await expect(page.getByRole('dialog', { name: 'Composer options' })).toBeVisible()
    await page.waitForTimeout(400)
    await shot(page, 'options', browserName)
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog', { name: 'Composer options' })).toBeHidden()
  }

  await page.evaluate(() => window.fakeBroker.script('running-agents'))
  await expect(page.getByText('Delegating both.')).toBeVisible()
  await page.getByText('Delegating both.').scrollIntoViewIfNeeded()
  await page.waitForTimeout(400)
  await shot(page, 'running', browserName)
})
