import { defineConfig } from '@playwright/test'
import { resolve } from 'node:path'

// Loaded as CommonJS: apps/mobile is not an ES module package.

const evidence = resolve(process.env.REALM_E2E_EVIDENCE ?? '/tmp/phosphor-realm-e2e')
const port = Number(process.env.REALM_E2E_PORT ?? 4179)
const vite = `node ${resolve(__dirname, '../../../node_modules/vite/bin/vite.js')}`
const config = resolve(__dirname, 'e2e/vite.config.mts')

/**
 * The shared compact shell through the realm entry: the page half is the packaged realm's,
 * the trusted half an in-page fake broker over the shared fake Host (e2e/__fixtures__).
 */
export default defineConfig({
  testDir: './e2e',
  outputDir: resolve(evidence, 'results'),
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['list']],
  use: {
    baseURL: `http://localhost:${port}`,
    trace: 'off',
    screenshot: 'only-on-failure',
    viewport: { width: 400, height: 850 },
  },
  webServer: {
    command: `${vite} build --config ${config} && ${vite} preview --config ${config} --port ${port} --strictPort`,
    url: `http://localhost:${port}/`,
    reuseExistingServer: false,
    timeout: 180_000,
    stdout: 'ignore',
  },
  projects: [
    { name: 'chromium', use: { browserName: 'chromium' } },
    { name: 'webkit', use: { browserName: 'webkit' } },
  ],
})
