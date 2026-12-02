import type { Judged } from './judge'
import type { OpsDispatcherDeps } from './ports'

/** `archive.purge --all` and `maintenance.run --plan` ask about the exact ids they will act on. */
export async function selectDestructiveTargets(
  deps: OpsDispatcherDeps,
  j: Judged,
  signal?: AbortSignal,
): Promise<Judged> {
  if (j.spec.name === 'archive.purge' && j.args.all === true && deps.archiveIds) {
    const { all: _all, ...rest } = j.args
    return { ...j, args: { ...rest, ids: await deps.archiveIds() } }
  }
  if (
    j.spec.name === 'maintenance.run' &&
    typeof j.args.plan === 'string' &&
    deps.maintenanceTargets
  ) {
    return {
      ...j,
      args: { ...j.args, targets: await deps.maintenanceTargets(j.args.plan, signal) },
    }
  }
  return j
}
