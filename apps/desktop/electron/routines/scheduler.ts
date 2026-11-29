import { RoutineScheduler as PortableScheduler } from '@phosphor/session-runtime/routines/scheduler'
import { shutdownApproval } from '../shutdown-approval'
import { inAppReadOnly } from '../local-machine/mode'
import type { RoutineRun } from '@shared/routines'
import type { RoutineRepository } from '@phosphor/session-runtime/routines/repository'
import type { RoutineExecutor } from '@phosphor/session-runtime/routines/scheduler'

/** Desktop keeps its shutdown approval gate for every scheduler caller. */
export class RoutineScheduler extends PortableScheduler {
  constructor(
    repository: RoutineRepository,
    execute: RoutineExecutor,
    changed: () => void = () => {},
    now: () => number = Date.now,
    notify: (run: RoutineRun) => void = () => {},
  ) {
    super(repository, execute, changed, now, notify, shutdownApproval)
  }

  /** Read-only in-app (the merge question is pending): routines stay readable, no run launches. */
  override tick(): void {
    if (!inAppReadOnly()) super.tick()
  }
}
