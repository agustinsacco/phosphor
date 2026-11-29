import type { MachineView } from '@shared/control-api'
import type { HostConnectionView } from '@shared/ipc'
import { useMachinesStore } from '@/stores/machines'

/**
 * The directory's record for the machine a Host section configures. This Mac's
 * service carries its own (`directoryRecord`): its socket slot is not its
 * directory id, and the machines list leaves that record out.
 */
export function useDirectoryRecord(
  hostId: string,
  connection: Pick<HostConnectionView, 'directoryRecord'> | undefined,
): MachineView | undefined {
  const listed = useMachinesStore((s) => s.machines.find((m) => m.id === hostId))
  return connection?.directoryRecord ?? listed
}
