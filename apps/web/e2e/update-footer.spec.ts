import type { ClientFrame } from '@phosphor/shared/host-protocol'
import { expect, test } from './fixture'

test.use({ agentOps: true })

for (const width of [360, 1200]) {
  test(`the update offer fits its slot at ${width}px and opens Advanced`, async ({
    page,
    stack,
  }) => {
    await page.setViewportSize({ width, height: 850 })
    await page.routeWebSocket('**/fixture-host', (route) => {
      const server = route.connectToServer()
      route.onMessage((raw) => {
        const frame = JSON.parse(raw.toString()) as ClientFrame
        if (
          frame.type === 'call' &&
          frame.method === 'ops.run' &&
          (frame.params as { op?: string })?.op === 'machine.status'
        ) {
          route.send(
            JSON.stringify({
              type: 'result',
              id: frame.id,
              ok: true,
              data: {
                status: 'ok',
                text: 'Machine status',
                applies: 'now',
                data: {
                  pause: { kind: 'none' },
                  update: { supported: true, available: '99.0.0' },
                },
              },
            }),
          )
        } else server.send(raw)
      })
    })
    await page.goto(stack.origin)
    await page.getByRole('button', { name: 'Sign in with GitHub', exact: true }).click()
    await expect(page.getByTestId('home-board')).toBeVisible()
    await page.goto(`${stack.origin}/lanes/${stack.hostId}`)
    const offer = page
      .getByTestId('updates-footer')
      .getByRole('button', { name: /Update available/ })
    await expect(offer).toBeEnabled()
    const metrics = await offer.evaluate((button) => {
      const bounds = button.getBoundingClientRect()
      const clip = button.parentElement!.getBoundingClientRect()
      const style = getComputedStyle(button)
      return {
        fits: bounds.left >= clip.left && bounds.right <= clip.right,
        radius: parseFloat(style.borderTopLeftRadius),
        padding: parseFloat(style.paddingInlineStart),
        height: bounds.height,
      }
    })
    expect(metrics.fits, 'the animation wrapper must not crop either corner').toBe(true)
    expect(metrics.radius).toBeGreaterThanOrEqual(6)
    expect(metrics.padding).toBeGreaterThanOrEqual(10)
    if (width === 360) expect(metrics.height).toBeGreaterThanOrEqual(44)
    await offer.click()
    await expect(
      page.getByTestId('settings-surface').getByRole('region', { name: 'Software', exact: true }),
    ).toBeVisible()
  })
}
