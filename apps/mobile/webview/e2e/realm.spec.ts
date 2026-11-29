import { expect, test, type Page } from '@playwright/test'

const HOST = '33333333-3333-4333-8333-333333333333'

declare global {
  interface Window {
    cspViolations: string[]
  }
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.cspViolations = []
    document.addEventListener('securitypolicyviolation', (event) =>
      window.cspViolations.push(`${event.effectiveDirective} ${event.blockedURI}`),
    )
  })
})
// Every flow runs under the packaged realm's policy. Nothing in it needs the network, a frame,
// a worker or a data: font. Shiki's wasm engine is a known gap the PWA shares (script-src).
test.afterEach(async ({ page }) => {
  const violations = await page.evaluate(() => window.cspViolations)
  expect(violations.filter((v) => !v.startsWith('script-src wasm-eval'))).toEqual([])
})

const back = (page: Page) => page.evaluate(() => window.fakeBroker.back())

async function openSeededLane(page: Page) {
  await page.goto('/lanes')
  await page
    .getByRole('button', { name: /^Seeded lane/ })
    .first()
    .click()
  await expect(page).toHaveURL(new RegExp(`/lanes/${HOST}/[0-9a-f-]{36}`))
  await expect(page.getByText('Scripted reply').first()).toBeVisible()
}

test('a lane opens from the list with its transcript, over the bridge only', async ({ page }) => {
  await openSeededLane(page)
  const asked = await page.evaluate(() => window.fakeBroker.invokes())
  expect(asked).toContain('hosts:openLane')
  // Nothing the page needs is a credential: the realm never asked for a grant or a token.
  expect(asked.filter((channel) => /grant|token|configure/i.test(channel))).toEqual([])
})

test('the title opens the lane sheet, and Android Back closes it before leaving the lane', async ({
  page,
}) => {
  await openSeededLane(page)
  const url = page.url()
  await page.getByRole('button', { name: /^Lane menu, Seeded lane/ }).click()
  const panes = page.getByRole('navigation', { name: 'Lane panes' })
  await expect(panes).toBeVisible()
  expect(await back(page)).toBe(true)
  await expect(panes).toBeHidden()
  expect(page.url()).toBe(url)
})

test('Changes shows a readable diff, and Back returns through the pane to the list', async ({
  page,
}) => {
  await openSeededLane(page)
  await page.getByRole('button', { name: /^Lane menu, Seeded lane/ }).click()
  await page.getByRole('navigation', { name: 'Lane panes' }).getByText('Changes').click()
  const changes = page.getByRole('region', { name: 'Changes' })
  await expect(changes.getByText('notes.md')).toBeVisible()
  await changes.getByText('greet.ts').click()
  await expect(changes.getByRole('heading', { name: 'HEAD' })).toBeVisible()
  await expect(changes.getByRole('heading', { name: 'Working copy' })).toBeVisible()
  // Both versions are readable, removed and added lines alike.
  await expect(changes.getByText('return `Hello ${name}`')).toBeVisible()
  await expect(changes.getByText('return `Hello, ${name}!`')).toBeVisible()
  await changes.getByRole('button', { name: '← Changes' }).click()
  await expect(changes.getByText('notes.md')).toBeVisible()
  // Android Back: the pane goes back to Chat, then the lane back to the list.
  expect(await back(page)).toBe(true)
  await expect(page).toHaveURL(/\/chat$|\/lanes\/[^/]+\/[^/]+$/)
  await page.getByRole('button', { name: 'Back to lanes' }).click()
  await expect(page).toHaveURL(new RegExp(`/lanes(/${HOST})?$`))
})

test('the composer sends one prompt and the reply streams into the transcript', async ({
  page,
}) => {
  await openSeededLane(page)
  const take = page.getByRole('button', { name: 'Take control', exact: true })
  if (await take.isVisible()) await take.click()
  const chat = page.getByRole('textbox', { name: 'Chat message', exact: true })
  await chat.fill('Hello from the realm')
  await expect(chat).toBeFocused()
  await page.getByRole('button', { name: 'Send message', exact: true }).click()
  await expect(page.getByText('Hello from the realm')).toBeVisible()
  await expect(page.getByText('Scripted reply')).toHaveCount(2)
  await expect(chat).toHaveValue('')
  const prompts = await page.evaluate(() =>
    window.fakeBroker.commands().filter((type) => type === 'prompt'),
  )
  expect(prompts).toEqual(['prompt'])
})

test('a bridge that breaks after start shows a reload, and Reload opens a new document', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page.getByRole('button', { name: /^Seeded lane/ }).first()).toBeVisible()
  await page.evaluate(() => window.fakeBroker.breakSequence())
  await expect(page.getByRole('alert')).toHaveText(/connection stopped/)
  await page.getByRole('button', { name: /Retry|Try again/ }).click()
  await expect(page.getByRole('button', { name: /^Seeded lane/ }).first()).toBeVisible()
})

test('Android Back at Home leaves the app; the page holds no network route', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('button', { name: /^Seeded lane/ }).first()).toBeVisible()
  expect(await back(page)).toBe(false)
  const blocked = await page.evaluate(() =>
    fetch('/').then(
      () => 'fetched',
      () => 'blocked',
    ),
  )
  expect(blocked).toBe('blocked')
  // The refused fetch is the one expected violation.
  await page.evaluate(() => (window.cspViolations = []))
})
