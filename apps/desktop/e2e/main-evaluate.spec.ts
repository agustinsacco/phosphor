import { expect, test } from '@playwright/test'
import { quietGithub } from './fixtures/github'
import { launch, shutdown, type Harness } from './fixtures/local-app'
import { evaluateMainIdempotent } from './fixtures/main-evaluate'

let harness: Harness

test.beforeEach(async () => {
  harness = await launch()
})

test.afterEach(async () => {
  await evaluateMainIdempotent(harness.app, () => {
    ;(globalThis as { stopBusy?: () => void }).stopBusy?.()
  })
  await shutdown(harness)
})

// V8's inspector holds an evaluate's promise weakly. A main process in the middle of a long,
// allocating task (as Desktop is around its first window under CI load) collects it.
test('quietGithub survives a busy, allocating main process', async () => {
  const { app } = harness
  await app.evaluate(() => {
    let running = true
    ;(globalThis as { stopBusy?: () => void }).stopBusy = () => (running = false)
    const busy = () => {
      if (!running) return
      const end = Date.now() + 300
      let garbage: number[][] = []
      while (Date.now() < end) {
        garbage.push(new Array<number>(1000).fill(Math.random()))
        if (garbage.length > 2000) garbage = []
      }
      setImmediate(busy)
    }
    setImmediate(busy)
  })
  for (let call = 0; call < 5; call++) await expect(quietGithub(app)).resolves.toBeUndefined()
})
