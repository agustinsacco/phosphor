import type { Page } from '@playwright/test'
import { test, expect } from './fixture'

/*
 * Chat → another pane → Chat returns to the row the reader left, on a phone and
 * in a wide browser, over a long wrapped transcript with a mid-history
 * compaction and a reconnect. A lane's first open, and a lane switch, land on
 * the latest turn.
 */

const TURNS = 18
const LOREM =
  'wraps across several lines on a phone so the transcript is long enough to scroll well past one screen, '
/** The fake pi answers with the prompt's PHX token, which takes letters only. */
const prompt = (n: number) => `PHX-row${String.fromCharCode(96 + n)} ${LOREM.repeat(3)}`

const scroller = (page: Page) => page.getByTestId('transcript-scroll')

/** The first transcript row whose top is in view, and how far below the scroller's top it sits. */
async function topRow(page: Page): Promise<{ text: string; offset: number }> {
  return scroller(page).evaluate((el) => {
    const top = el.getBoundingClientRect().top
    const rows = [...el.querySelectorAll<HTMLElement>('[data-find-row]')]
      .map((row) => ({
        text: (row.textContent ?? '').slice(0, 48),
        offset: Math.round(row.getBoundingClientRect().top - top),
      }))
      .filter((row) => row.offset >= 0)
      .sort((a, b) => a.offset - b.offset)
    return rows[0] ?? { text: '', offset: -1 }
  })
}
const atTail = (page: Page) =>
  scroller(page).evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight <= 4)

/** The lane's panes: the phone's lane menu, or the wide browser's tabs. */
async function showPane(page: Page, name: 'Chat' | 'Changes' | 'Files'): Promise<void> {
  const menu = page.getByRole('button', { name: /^Lane menu,/ })
  if (await menu.isVisible()) await menu.click()
  await page
    .getByRole('navigation', { name: 'Lane panes' })
    .getByRole('button', { name, exact: true })
    .click()
  if (name === 'Chat') await expect(scroller(page)).toBeVisible()
  else await expect(scroller(page)).toBeHidden()
}

async function send(page: Page, text: string): Promise<void> {
  const chat = page.getByRole('textbox', { name: 'Chat message', exact: true })
  await chat.fill(text)
  await chat.press('Enter')
  await expect(page.getByText(text.split(' ')[0]!, { exact: true })).toHaveCount(1)
}

/** Opens the lane and holds it, as a reader who took control does. */
async function openLane(page: Page, url: string): Promise<void> {
  await page.goto(url)
  const take = page.getByRole('button', { name: 'Take control', exact: true })
  const held = page.getByText('Controlled by you', { exact: true })
  await expect(take.or(held)).toBeVisible()
  if (await take.isVisible()) await take.click()
  await expect(held).toBeVisible()
}

/** In-app, as a reader moves between lanes: Back to the list, then the lane's row. */
async function switchTo(page: Page, title: string): Promise<void> {
  await page.getByRole('button', { name: 'Back to lanes', exact: true }).click()
  await page.locator('main.compact-main').getByRole('button', { name: title }).click()
  await expect(scroller(page)).toBeVisible()
}

async function compactNow(page: Page): Promise<void> {
  const menu = page.getByRole('button', { name: /^Lane menu,/ })
  if (await menu.isVisible()) await menu.click()
  else await page.getByRole('button', { name: 'Session options', exact: true }).click()
  await page.getByRole('button', { name: /^Compact now…/ }).click()
  await page.getByRole('button', { name: 'OK', exact: true }).click()
  await expect(page.getByText(/^Context compacted/).first()).toBeAttached()
}

/** Reads back from the tail with the wheel, as a reader does. */
async function readBack(page: Page): Promise<{ text: string; offset: number }> {
  const box = (await scroller(page).boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.wheel(0, -1600)
  await expect.poll(() => atTail(page)).toBe(false)
  // Sampled once the wheel has settled: two reads a beat apart agree.
  let row = await topRow(page)
  for (let settled = false; !settled;) {
    await page.waitForTimeout(250)
    const next = await topRow(page)
    settled = next.text === row.text && next.offset === row.offset
    row = next
  }
  expect(row.text).toMatch(/PHX-row|Context compacted/)
  return row
}

async function expectRow(page: Page, row: { text: string; offset: number }): Promise<void> {
  await expect
    .poll(async () => {
      const now = await topRow(page)
      return now.text === row.text && Math.abs(now.offset - row.offset) <= 2
    })
    .toBe(true)
}

test('Chat keeps its reading position across panes, a compaction and a reconnect', async ({
  stack,
  page,
}) => {
  test.setTimeout(240_000)
  await page.goto(stack.origin)
  await page.getByRole('button', { name: 'Sign in with GitHub', exact: true }).click()
  await expect(page.getByTestId('home-board')).toBeVisible()
  const lane = `${stack.origin}/lanes/${stack.hostId}/${stack.laneId}/chat`
  await openLane(page, lane)
  for (let n = 1; n <= TURNS; n++) {
    await send(page, prompt(n))
    if (n === TURNS / 2) await compactNow(page)
  }

  for (const width of [400, 1100]) {
    await page.setViewportSize({ width, height: 850 })
    // First open lands on the latest turn.
    await openLane(page, lane)
    await expect(page.getByText(prompt(TURNS).split(' ')[0]!, { exact: true })).toBeInViewport()
    await expect.poll(() => atTail(page)).toBe(true)

    // Read back, look at Changes, come back to the same row.
    let row = await readBack(page)
    await showPane(page, 'Changes')
    await showPane(page, 'Chat')
    await expectRow(page, row)

    // While following, the view stays at the tail across a pane.
    await page.getByRole('button', { name: 'Jump to bottom', exact: true }).click()
    await expect.poll(() => atTail(page)).toBe(true)
    await showPane(page, 'Files')
    await showPane(page, 'Chat')
    await expect.poll(() => atTail(page)).toBe(true)

    // A reconnect keeps the lane and its place; a pane after it still returns there.
    row = await readBack(page)
    const release = stack.holdHost()
    try {
      await expect(
        page
          .getByRole('status')
          .filter({ hasText: /Reconnecting/ })
          .first(),
      ).toBeVisible()
    } finally {
      release()
    }
    await expect(page.getByText('Controlled by you', { exact: true })).toBeVisible()
    await expectRow(page, row)
    await showPane(page, 'Changes')
    await showPane(page, 'Chat')
    await expectRow(page, row)

    // Another lane, then back: the place is not carried over; it opens at the tail.
    await readBack(page)
    await switchTo(page, 'Second synthetic lane')
    await switchTo(page, 'Synthetic acceptance lane')
    await expect.poll(() => atTail(page)).toBe(true)
  }
})
