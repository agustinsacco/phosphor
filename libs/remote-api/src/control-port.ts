import type { AccountView } from '@phosphor/shared/account'
import type { BrainAccess } from '@phosphor/shared/brain-access'
import type { GrantIssueResponse } from '@phosphor/shared/control-api'
import type { IpcInvokeMap } from '@phosphor/shared/ipc'

type DirectoryResult<C extends keyof IpcInvokeMap> = Promise<IpcInvokeMap[C]['result']>

/** Control owns credentials; the adapter needs only the session's client id and authority epoch. */
export interface RemoteControl {
  view(): AccountView
  session(): { clientId: string } | null
  generation(): number
  refresh(): Promise<void>
  signIn(): AccountView | Promise<AccountView>
  signOut(): Promise<AccountView>
  invalidate(): void
  dispose(): void
  machines(): DirectoryResult<'control:machines'>
  lookup(code: string): DirectoryResult<'control:lookupEnrollment'>
  approve(code: string, label: string): DirectoryResult<'control:approveEnrollment'>
  rename(id: string, label: string): DirectoryResult<'control:renameMachine'>
  setMachineReach(id: string, enabled: boolean): DirectoryResult<'control:setMachineReach'>
  remove(id: string): DirectoryResult<'control:removeMachine'>
  configure(hostId: string, enabled?: boolean): void
  grant(hostId: string, brainAccess?: readonly BrainAccess[]): Promise<GrantIssueResponse>
}

export interface ControlEvents {
  changed(view: AccountView): void
  /** Clear the prior authority before publishing the next account. */
  invalidate(owner: string | null): void
}
