import type { ElectronApplication } from '@playwright/test'
import type * as Electron from 'electron'

/**
 * Playwright's wording of V8's "Promise was collected". The inspector holds an
 * evaluate's result promise weakly; a call that lands inside a long, allocating
 * main-process task (Desktop around its first window under CI load) can be
 * collected before that task ends. The app is still running, and a call that
 * lands between tasks succeeds, so the call is sent again until one does. The
 * test's timeout bounds a main process that never yields.
 */
const COLLECTED = 'Resulting promise was garbage collected'

/** `app.evaluate` for a function that is safe to run more than once. */
export async function evaluateMainIdempotent<R>(
  app: ElectronApplication,
  fn: (electron: typeof Electron) => R | Promise<R>,
): Promise<R> {
  for (;;) {
    try {
      return await app.evaluate(fn)
    } catch (error) {
      if (!String(error).includes(COLLECTED)) throw error
    }
  }
}
