import { expect, test, type Locator } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'

const SLACK_PROMPT = 'Also see https://acme.slack.com/archives/C0123ABCD/p1700000000123456'
const shots = resolve(process.env.REALM_E2E_EVIDENCE ?? '/tmp/phosphor-realm-e2e', 'layout')

test('the Android realm leaves the system insets to the native view', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('compact-shell')).toBeVisible()
  // PhosphorWebView.kt pads the WebView by the system bars and cutout: the page adds none.
  const insets = await page.evaluate(() => {
    const style = getComputedStyle(document.documentElement)
    return ['top', 'right', 'bottom', 'left'].map((side) =>
      style.getPropertyValue(`--px-safe-${side}`).trim(),
    )
  })
  expect(insets).toEqual(['0px', '0px', '0px', '0px'])
})

/** Whether two boxes share any pixels. */
async function overlaps(a: Locator, b: Locator) {
  const [one, two] = [await a.boundingBox(), await b.boundingBox()]
  if (!one || !two) throw new Error('Not laid out')
  return (
    one.x < two.x + two.width &&
    two.x < one.x + one.width &&
    one.y < two.y + two.height &&
    two.y < one.y + one.height
  )
}

for (const viewport of [
  { width: 412, height: 915 },
  { width: 360, height: 740 },
]) {
  test(`a lane header with widgets never draws over its title at ${viewport.width}px`, async ({
    page,
  }, info) => {
    await page.setViewportSize(viewport)
    await page.goto('/lanes')
    await page
      .getByRole('button', { name: /^NFI-T reconnect/ })
      .first()
      .click()
    const header = page.locator('header.compact-lane-header')
    await expect(header.getByTestId('lane-pr-status')).toBeVisible()
    // A Slack thread in the transcript adds the second widget.
    const take = page.getByRole('button', { name: 'Take control', exact: true })
    if (await take.isVisible()) await take.click()
    await page.getByRole('textbox', { name: 'Chat message', exact: true }).fill(SLACK_PROMPT)
    await page.getByRole('button', { name: 'Send message', exact: true }).click()
    await expect(header.getByTestId('lane-slack-threads')).toBeVisible()
    mkdirSync(shots, { recursive: true })
    await page.screenshot({
      path: resolve(shots, `${info.project.name}-${viewport.width}x${viewport.height}.png`),
    })
    const title = header.locator('.compact-lane-title')
    for (const control of [
      header.getByRole('button', { name: /Search lanes/ }),
      header.getByTestId('lane-pr-status'),
      header.getByTestId('lane-slack-threads'),
      header.getByRole('button', { name: 'Back to lanes' }),
    ])
      expect(await overlaps(title, control)).toBe(false)
    // The title truncates inside its own box.
    const text = title.locator('.compact-lane-title-text > span').first()
    const [clip, box] = [await title.boundingBox(), await text.boundingBox()]
    expect(box!.x + box!.width).toBeLessThanOrEqual(clip!.x + clip!.width + 0.5)
  })
}
