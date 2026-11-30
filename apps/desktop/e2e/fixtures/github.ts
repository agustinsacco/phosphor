import type { ElectronApplication } from '@playwright/test'
import { evaluateMainIdempotent } from './main-evaluate'

/**
 * E2E never reaches GitHub. A spec that stubs branch discovery makes the
 * renderer read those PRs by number too, and the real handler would run the
 * machine's own `gh`. Status by number reads as unavailable unless a spec
 * stubs `gh:prSummaries` itself.
 */
export async function quietGithub(app: ElectronApplication): Promise<void> {
  await evaluateMainIdempotent(app, ({ ipcMain }) => {
    ipcMain.removeHandler('gh:prSummaries')
    ipcMain.handle('gh:prSummaries', () => null)
  })
}
