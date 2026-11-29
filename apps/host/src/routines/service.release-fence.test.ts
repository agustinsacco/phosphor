import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { newRoutine } from '@phosphor/shared/routines'
import { createLifecycle } from '../session/lifecycle'
import type { HostRuntime } from '../session/runtime'
import { createHostRoutines } from './service'

const cleanups: (() => Promise<void> | void)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup()
})

/** Routines over a ready lifecycle whose pi start, like the runtime's, asserts it takes new work. */
function setup() {
  const directory = mkdtempSync(join(realpathSync(tmpdir()), 'host-routines-fence-'))
  const root = join(directory, 'repo')
  mkdirSync(root)
  const life = createLifecycle(vi.fn())
  life.to('validating')
  life.to('ready')
  let clock = Date.parse('2026-01-05T10:00:00Z')
  const startRoutine = vi.fn(() => {
    life.assertReady()
    return Promise.reject(new Error('no pi in this test'))
  })
  const runtime = { life, list: () => [], startRoutine } as unknown as HostRuntime
  const routines = createHostRoutines({
    directory,
    uid: process.getuid?.(),
    store: { listRepositories: () => [{ id: 'repo', path: root }] } as never,
    runtime,
    changed: vi.fn(),
    now: () => clock,
  })
  cleanups.push(async () => {
    await routines.close()
    rmSync(directory, { recursive: true, force: true })
  })
  const due = clock + 60_000
  routines.scheduler.save({
    ...newRoutine(root),
    name: 'Report',
    instructions: 'Report.',
    provider: 'fake',
    model: 'fake-model',
    isolated: false,
    schedule: { kind: 'once', at: due },
    enabled: true,
    trusted: true,
  })
  return { routines, life, startRoutine, pastDue: () => (clock = due + 1000) }
}

it('holds a due scheduled run while an owner release fence holds, and claims it once the fence lifts', async () => {
  const { routines, life, startRoutine, pastDue } = setup()
  pastDue()
  const lift = life.fenceRelease()

  routines.scheduler.tick()
  expect(routines.scheduler.repository.pending().filter((r) => r.status === 'running')).toEqual([])
  await new Promise((resolve) => setImmediate(resolve))
  expect(startRoutine).not.toHaveBeenCalled()
  expect(routines.scheduler.repository.history(undefined, 0, 10)).toEqual([])

  lift()
  routines.scheduler.tick()
  await vi.waitFor(() => expect(startRoutine).toHaveBeenCalledTimes(1))
})
