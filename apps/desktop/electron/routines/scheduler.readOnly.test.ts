import { afterAll, expect, it, vi } from 'vitest'
import { newRoutine } from '@shared/routines'
import { RoutineRepository } from '@phosphor/session-runtime/routines/repository'
import { decideLocalRuntimeMode } from '../local-machine/mode'
import { RoutineScheduler } from './scheduler'

/** Read-only in-app: routines stay readable and editable, but no run launches. */

const repo = new RoutineRepository(':memory:')
afterAll(() => repo.close())

it('launches no run while This Mac is read-only, and still reads its routines', async () => {
  decideLocalRuntimeMode('in-app', { readOnly: true })
  const execute = vi.fn()
  const scheduler = new RoutineScheduler(
    repo,
    execute,
    () => {},
    () => Date.now(),
  )
  const now = Date.now()
  const routine = repo.save(
    {
      ...newRoutine('/workspace'),
      name: 'Nightly',
      instructions: 'Check',
      provider: 'test',
      model: 'test',
      trusted: true,
      enabled: true,
    },
    now - 3600_000,
  )
  scheduler.runNow(routine.id, '00000000-0000-4000-8000-000000000001')
  scheduler.tick()
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(execute).not.toHaveBeenCalled()
  expect(scheduler.snapshot().routines.map((r) => r.id)).toEqual([routine.id])
  expect(repo.history(routine.id, 0, 50)).toEqual(expect.anything())
})
