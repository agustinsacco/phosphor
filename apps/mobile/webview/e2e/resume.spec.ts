import { expect, test, type Page } from '@playwright/test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const HOST = '33333333-3333-4333-8333-333333333333'
const shots = resolve(process.env.REALM_E2E_EVIDENCE ?? '/tmp/phosphor-realm-e2e', 'resume')
/** A phone's Control read and tailnet dial take this long after a wake. */
const LATENCY_MS = 700

declare global {
  interface Window {
    screens: string[]
  }
}

/** Every distinct screen the page shows from now on, in order, as a short label. */
async function recordScreens(page: Page) {
  await page.evaluate(() => {
    window.screens = []
    const label = () => {
      const text = document.body.innerText
      const parts = [
        text.includes('Scripted reply') && 'transcript',
        /unavailable/i.test(text) && 'unavailable',
        (document.querySelector('main [role="status"][aria-busy="true"]') ||
          /Could not read/.test(text)) &&
          'waiting',
        document.querySelector('[data-testid="opening-lane"]') && 'opening',
        document.querySelector('[data-testid="startup-screen"]') && 'startup',
        document.querySelector('[data-testid="compact-reconnecting"]') && 'reconnect-status',
      ]
      return parts.filter(Boolean).join('+') || 'blank'
    }
    const note = () => {
      const next = label()
      if (window.screens.at(-1) !== next) window.screens.push(next)
    }
    note()
    new MutationObserver(note).observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
    })
  })
}

async function film(page: Page, name: string, ms: number) {
  mkdirSync(shots, { recursive: true })
  const end = Date.now() + ms
  for (let n = 0; Date.now() < end; n++)
    await page.screenshot({ path: resolve(shots, `${name}-${String(n).padStart(2, '0')}.png`) })
}

async function openSeededLane(page: Page) {
  await page.goto('/lanes')
  await page
    .getByRole('button', { name: /^Seeded lane/ })
    .first()
    .click()
  await expect(page).toHaveURL(new RegExp(`/lanes/${HOST}/[0-9a-f-]{36}`))
  await expect(page.getByText('Scripted reply').first()).toBeVisible()
  await page.evaluate((ms) => window.fakeBroker.latency(ms), LATENCY_MS)
  await recordScreens(page)
}

/** The transcript never left, nothing claimed the lane was gone, and no loader replaced it. */
async function expectKeptInPlace(page: Page, name: string, url: string) {
  await expect(page.getByTestId('compact-reconnecting')).toBeHidden({ timeout: 5000 })
  await expect(page.getByText('Scripted reply').first()).toBeVisible()
  const screens = await page.evaluate(() => window.screens)
  writeFileSync(resolve(shots, `${name}-screens.txt`), screens.join('\n') + '\n')
  expect(screens.every((screen) => screen.startsWith('transcript'))).toBe(true)
  expect(screens).toContain('transcript+reconnect-status')
  expect(page.url()).toBe(url)
}

test.use({ viewport: { width: 412, height: 915 } })

test('a lane stays on screen when the pool suspends in the background', async ({ page }, info) => {
  await openSeededLane(page)
  const url = page.url()
  const name = `${info.project.name}-background`
  await page.evaluate(() => window.fakeBroker.suspend())
  await film(page, `${name}-suspended`, 600)
  await page.evaluate(() => void window.fakeBroker.resume())
  await film(page, `${name}-resumed`, 2500)
  await expectKeptInPlace(page, name, url)
})

test('a lane stays on screen when the frozen grace suspends only at the foreground', async ({
  page,
}, info) => {
  await openSeededLane(page)
  const url = page.url()
  const name = `${info.project.name}-late`
  await page.evaluate(() => window.fakeBroker.lifecycle('background'))
  await page.evaluate(() => void window.fakeBroker.resume({ late: true }))
  await film(page, `${name}-resumed`, 2500)
  await expectKeptInPlace(page, name, url)
})
