import { checkRoutine, readRoutineInput } from '@phosphor/session-runtime/routines/preflight'
import type { RemoteRoutineInput } from '@phosphor/shared/host-protocol-routines'
import { OpRefusal } from '@phosphor/session-runtime/ops/builtins'
import { promoteRoutine } from './promotion'
import { join } from 'node:path'
import { RoutineRepository } from '@phosphor/session-runtime/routines/repository'
import { RoutineScheduler } from '@phosphor/session-runtime/routines/scheduler'
import {
  isRoutineSession,
  routineSessionForPath,
  observeRoutineSession,
} from '@phosphor/session-runtime/routines/ownership'
import type { RoutineOp } from '@phosphor/shared/host-protocol-routines'
import type { HostCapability } from '@phosphor/shared/remote-host'
import { prepareStateDirectory, prepareStateFile } from '../lanes/state-dir'
import { createRoutineExecutor } from './runner'
import { admittedRoutineRoot, executeRoutineOperation } from './operations'
import { createRoutineQueries } from './queries'
import { PAUSED_MESSAGE } from '../lanes/pause'
import type { HostRoutineOptions, HostRoutineState } from './service-state'

export function routineOwnership(cancel: (id: string) => Promise<void>) {
  return {
    owns: isRoutineSession,
    sessionForPath: routineSessionForPath,
    observe: observeRoutineSession,
    cancel,
  }
}
export function createHostRoutines(ports: HostRoutineOptions) {
  const options = {
    ...ports,
    changed: () => {
      ports.changed()
      ports.resourceChanged?.({ kind: 'routines' })
    },
  }
  const directory = join(options.directory, 'routines')
  prepareStateDirectory(directory, options.uid)
  const repository = new RoutineRepository(prepareStateFile(directory, options.uid))
  const now = options.now ?? Date.now
  const state: HostRoutineState = {
    options,
    repository,
    now,
    closing: false,
    deleting: new Set(),
    stopped: undefined,
    closed: false,
    scheduler: new RoutineScheduler(
      repository,
      createRoutineExecutor(options.runtime, (path) => admittedRoutineRoot(options, path)),
      options.changed,
      now,
      () => {},
      {
        // A pause, an owner release's fence or a drain stops ticks, so due runs wait instead of
        // being claimed and failing at their pi start; a lifted fence's next tick claims them.
        get closing() {
          return (
            state.closing || options.paused?.() === true || options.runtime.life.takesReadsOnly()
          )
        },
        assertCanStart() {
          if (state.closing) throw new Error('stopping')
          if (options.paused?.()) throw new Error(PAUSED_MESSAGE)
          options.runtime.life.assertReady()
        },
      },
    ),
  }
  const stop = () => {
    state.closing = true
    return (state.stopped ??= state.scheduler.stop())
  }
  return {
    feature: createRoutineQueries(state),
    scheduler: state.scheduler,
    check: (input: RemoteRoutineInput) => preflight(options, input),
    promote: (id: string, signal: AbortSignal) => promoteRoutine(state, id, signal),
    sessionPathForRun: (id: string) => repository.run(id).sessionPath,
    start() {
      state.scheduler.start()
    },
    stop,
    /** Runs in flight, for a service pause to wait on. */
    running: () => repository.pending().filter((run) => run.status === 'running').length,
    /** A pause ended: start whatever queued while it held. */
    resume: () => state.scheduler.tick(),
    async close() {
      await stop()
      if (!state.closed) {
        state.closed = true
        repository.close()
      }
    },
    async cancelSession(id: string) {
      const run = repository.pending().find((run) => run.sessionId === id)
      if (!run) throw new Error('routine owner unavailable')
      await state.scheduler.cancelAndWait(run.id)
    },
    execute: (raw: RoutineOp, requestId: string, caps: readonly HostCapability[]) =>
      executeRoutineOperation(state, raw, requestId, caps),
  }
}
export type HostRoutines = ReturnType<typeof createHostRoutines>

async function preflight(
  options: HostRoutineOptions,
  { repositoryId, ...input }: RemoteRoutineInput,
) {
  const configured = options.store.listRepositories().find((root) => root.id === repositoryId)
  if (!configured) throw new OpRefusal('bad-request', 'Choose an admitted repository.')
  try {
    admittedRoutineRoot(options, configured.path)
    const definition = await readRoutineInput({ ...input, workspacePath: configured.path })
    return await checkRoutine(
      definition,
      () => options.checkPi?.(),
      (path) => options.runtime.list().some((session) => session.workspacePath === path),
    )
  } catch (error) {
    if (error instanceof OpRefusal) throw error
    const message =
      error instanceof Error && !('code' in error) ? error.message : 'Workspace unavailable.'
    throw new OpRefusal('bad-request', message)
  }
}
