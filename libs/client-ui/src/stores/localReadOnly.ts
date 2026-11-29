import { create } from 'zustand'
import { ipcErrorText } from '@phosphor/shared/errors'
import type { LocalMachineStatus } from '@phosphor/shared/ipc'

/** The one line a read-only This Mac shows where a lane would start. */
export const LOCAL_READ_ONLY_LINE = 'Answer the merge question in Settings → Advanced first.'

/**
 * This Mac in-app while the merge question is pending (`LocalMachineStatus.readOnly`):
 * Desktop starts, resumes and edits none of its lanes. Main's field alone decides it,
 * followed from the first reader on; false where the bridge has no local machine status.
 */
const useReadOnlyStore = create<{ readOnly: boolean }>(() => ({ readOnly: false }))

let following = false
function follow(): void {
  const phosphor = typeof window === 'undefined' ? undefined : window.phosphor
  if (following || !phosphor?.onLocalMachineChanged) return
  following = true
  let pushed = false
  const take = (status: LocalMachineStatus) =>
    useReadOnlyStore.setState({ readOnly: status.readOnly === true })
  phosphor.onLocalMachineChanged((status) => {
    pushed = true
    take(status)
  })
  // A push is newer than this first read; the read only fills in until one arrives.
  phosphor.invoke('app:localMachine').then(
    (status) => {
      if (!pushed) take(status)
    },
    () => undefined,
  )
}

export function useLocalReadOnly(): boolean {
  follow()
  return useReadOnlyStore((s) => s.readOnly)
}

export function localReadOnly(): boolean {
  follow()
  return useReadOnlyStore.getState().readOnly
}

/** Main's read-only refusal, as it crosses IPC. */
export function isLocalReadOnlyRefusal(error: unknown): boolean {
  return ipcErrorText(error).includes(LOCAL_READ_ONLY_LINE)
}

/** Before a lane write of several steps: refuse while read-only, so none of them runs. */
export function assertLocalLaneWrites(): void {
  if (localReadOnly()) throw new Error(LOCAL_READ_ONLY_LINE)
}
