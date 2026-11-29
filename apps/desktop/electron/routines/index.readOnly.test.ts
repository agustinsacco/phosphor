import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, expect, it, vi } from 'vitest'
import type * as StubModule from '../pi/stub'

const dir = vi.hoisted(() => ({ path: '' }))
vi.mock('electron', () => ({
  app: { isPackaged: false, getPath: () => dir.path },
  Notification: { isSupported: () => false },
}))
vi.mock('../pi/stub', async (original) => ({
  ...(await original<typeof StubModule>()),
  piStubPath: () => '/stub',
}))
vi.mock('../broadcast', () => ({ broadcast: vi.fn() }))
vi.mock('./background', () => ({ configureRoutineBackground: vi.fn() }))
import { configureRoutineBackground } from './background'
import { routinesSnapshot, startRoutines, stopRoutines } from './index'

/** Read-only in-app opens routines for reading: no scheduler, so no background tray either. */

dir.path = mkdtempSync(join(tmpdir(), 'routines-read-only-'))
afterAll(async () => {
  await stopRoutines()
  rmSync(dir.path, { recursive: true, force: true })
})

it('reads the routines database without restoring the background tray', () => {
  startRoutines({ schedule: false })
  expect(routinesSnapshot()).toMatchObject({ routines: [], runs: [] })
  expect(routinesSnapshot().error).toBeFalsy()
  expect(configureRoutineBackground).not.toHaveBeenCalled()
})
