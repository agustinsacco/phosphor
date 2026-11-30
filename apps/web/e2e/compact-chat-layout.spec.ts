import type { Page } from '@playwright/test'
import { resolve } from 'node:path'
import { test, expect } from './fixture'

/*
 * The phone's lane chat at phone sizes with touch: tools, a failing tool, Claude Code
 * markers, a finished and a running delegation, Markdown with a table, and the composer.
 * The turn is scripted into the page (`lane-script.ts`); the lane reports no models.
 * With WEB_UX_SHOTS set, each state is also saved as `<WEB_UX_PREFIX>-<state>-<size>.png`.
 */
const SIZES = {
  webkit: [{ width: 390, height: 844 }],
  chromium: [
    { width: 412, height: 915 },
    { width: 360, height: 740 },
  ],
} as const
type Size = { width: number; height: number }

test.use({
  hasTouch: true,
  isMobile: async ({ browserName }, use) => use(browserName === 'chromium'),
})

async function shot(page: Page, state: string, browserName: string, { width, height }: Size) {
  const dir = process.env.WEB_UX_SHOTS
  if (!dir) return
  const name = `${process.env.WEB_UX_PREFIX ?? 'shot'}-${state}-${width}x${height}-${browserName}.png`
  await page.screenshot({ path: resolve(dir, name) })
}

/** Boxes that must never overlap the transcript: the notices above and below it. */
async function overlapsTranscript(page: Page, selector: string): Promise<boolean> {
  return page.evaluate((selector) => {
    const scroller = document.querySelector('[data-testid="transcript-scroll"]')!
    const t = scroller.getBoundingClientRect()
    return [...document.querySelectorAll(selector)].some((el) => {
      const r = el.getBoundingClientRect()
      return r.height > 0 && r.bottom > t.top + 0.5 && r.top < t.bottom - 0.5
    })
  }, selector)
}

async function openScriptedLane(page: Page, origin: string, lane: string) {
  await page.addInitScript(() => {
    window.laneWithoutModels = true
  })
  await page.goto(origin)
  await page.getByRole('button', { name: 'Sign in with GitHub', exact: true }).click()
  await expect(page.getByTestId('home-board')).toBeVisible()
  await page.goto(`${origin}${lane}`)
  const take = page.getByRole('button', { name: 'Take control', exact: true })
  const held = page.getByText('Controlled by you', { exact: true })
  await expect(take.or(held)).toBeVisible()
  if (await take.isVisible()) await take.click()
  await expect(page.getByRole('textbox', { name: 'Chat message', exact: true })).toBeVisible()
  await page.evaluate(() => window.scriptLane('settled'))
  await expect(page.getByText('I fixed the first one')).toBeVisible()
}

for (const size of [...SIZES.webkit, ...SIZES.chromium]) {
  test(`the lane chat at ${size.width}x${size.height}: tools, Markdown, agents and the composer`, async ({
    stack,
    page,
    browserName,
  }) => {
    const sizes: readonly Size[] = SIZES[browserName as keyof typeof SIZES]
    test.skip(!sizes.includes(size), 'Another engine covers this size')
    await page.setViewportSize(size)
    await openScriptedLane(page, stack.origin, `/lanes/${stack.hostId}/${stack.laneId}/chat`)
    await chatAtPhoneSize(page, (state) => shot(page, state, browserName, size))
  })
}

async function chatAtPhoneSize(page: Page, shot: (state: string) => Promise<void>) {
  await page.waitForTimeout(400)
  // One no-model notice, beside the composer, and never over the transcript.
  await expect(page.getByText('No models configured', { exact: true })).toHaveCount(1)
  // Polled: WebKit settles the header's fractional height a frame after the lane opens.
  await expect.poll(() => overlapsTranscript(page, '.no-models-notice')).toBe(false)
  await shot('tail')

  await page.getByText('Audit the auth refresh path').scrollIntoViewIfNeeded()
  await page
    .getByText('Audit the auth refresh path')
    .evaluate((el) => el.scrollIntoView({ block: 'start' }))
  await page.waitForTimeout(400)
  await shot('tools')

  // The scripted run's summary (the lane's latest) stays one line, its failure count included.
  const group = page.getByTestId('activity-summary').last()
  const summaryLines = await group.evaluate((el) => {
    const label = el.querySelector('span')!
    return Math.round(
      label.getBoundingClientRect().height / parseFloat(getComputedStyle(label).lineHeight),
    )
  })
  expect(summaryLines).toBe(1)
  await expect(group.getByText('1 failed')).toBeInViewport()
  await group.click()
  await expect(group).toHaveAttribute('aria-expanded', 'true')
  await page.waitForTimeout(400)
  // Every tool is one compact line.
  const rows = await page
    .locator('.tool-card > button')
    .evaluateAll((buttons) => buttons.map((b) => b.getBoundingClientRect().height))
  expect(rows.length).toBeGreaterThan(3)
  expect(Math.max(...rows)).toBeLessThanOrEqual(44)
  await shot('tools-open')

  await page.getByRole('button', { name: /npm test -- auth/ }).click()
  await expect(page.getByText('refreshes an expired token').first()).toBeVisible()
  await page.waitForTimeout(400)
  await shot('tool-detail')

  // Model, Swarm, context and Rules are one sheet away.
  await page.getByRole('button', { name: 'Composer options' }).click()
  await expect(page.getByRole('dialog', { name: 'Composer options' })).toBeVisible()
  await page.waitForTimeout(400)
  await shot('options')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: 'Composer options' })).toBeHidden()

  await page.evaluate(() => window.scriptLane('running-agents'))
  await expect(page.getByText('Delegating both.')).toBeVisible()
  await page.getByText('Delegating both.').scrollIntoViewIfNeeded()
  await page.waitForTimeout(400)
  await shot('running')
  await expect(page.getByTestId('agents-working-chip')).toBeVisible()
}
