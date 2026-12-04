import { test, expect } from '@playwright/test'
import { REMOTE_TEST_TIMEOUT, remoteHostFixture } from './fixtures/remote-host'

/**
 * The machine chooser's list has no fixed size: every machine on the account is
 * a row, then **All machines**, then `+ Add machine`. A box capped only at
 * `max-h-[70vh]` measured nothing, so those last rows fell under the bottom edge
 * of the window with no scrollbar to say the list went on. The anchored box caps
 * itself at the room the window has left and sits above the sidebar that clips,
 * and the two rows it lost are pinned below the part that scrolls.
 */
test('the machine chooser opens inside the window it was opened from', async () => {
  test.setTimeout(REMOTE_TEST_TIMEOUT)
  const h = await remoteHostFixture()
  try {
    await h.signIn()
    // A short window is where the list runs out of room first.
    await h.page.setViewportSize({ width: 1280, height: 520 })
    await h.page.getByRole('button', { name: 'Machine filter', exact: true }).click()
    const box = h.page.locator('[data-popup-menu]')
    await expect(box).toBeVisible()
    // Both actions are rows, which is what the overflow used to cut first.
    await expect(box.getByText('All machines')).toBeVisible()
    await expect(box.getByText('+ Add machine')).toBeVisible()
    const fit = await box.evaluate((el) => {
      const rect = el.getBoundingClientRect()
      return {
        bottom: Math.round(rect.bottom),
        viewport: window.innerHeight,
        // The cap floating-ui writes from the room it measured, not `70vh`.
        capped: el.style.maxHeight,
        position: getComputedStyle(el).position,
        clippedBy: el.parentElement === document.body ? 'nothing' : 'the sidebar',
      }
    })
    expect(fit.position).toBe('fixed')
    expect(fit.capped).not.toBe('')
    expect(fit.clippedBy).toBe('nothing')
    expect(fit.bottom).toBeLessThanOrEqual(fit.viewport)
    expect(await h.page.evaluate(() => document.documentElement.scrollTop)).toBe(0)
    // The box itself no longer scrolls. Its middle does, and the two rows that
    // fell out of the window first sit in a footer outside it: a long machine
    // list can run out of room, and **All machines** / `+ Add machine` cannot.
    const model = await box.evaluate((el) => {
      const scroller = [...el.children].find(
        (child) => getComputedStyle(child).overflowY === 'auto',
      )
      return {
        boxScrolls: getComputedStyle(el).overflowY === 'auto',
        scrolls: !!scroller,
        machineRow: scroller?.textContent?.includes('All machines') ?? null,
        addRow: scroller?.textContent?.includes('+ Add machine') ?? null,
        footerReadable:
          el.textContent?.includes('All machines') && el.textContent?.includes('+ Add machine'),
      }
    })
    expect(model).toEqual({
      boxScrolls: false,
      scrolls: true,
      machineRow: false,
      addRow: false,
      footerReadable: true,
    })
  } finally {
    await h.close()
  }
})
