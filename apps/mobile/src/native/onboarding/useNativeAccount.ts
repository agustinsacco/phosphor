import { useSyncExternalStore } from 'react'
import type { NativeAccount, NativeAccountState } from '../account'

/** The account's state as React state; re-renders on every account change. */
export function useNativeAccount(
  account: Pick<NativeAccount, 'state' | 'subscribe'>,
): NativeAccountState {
  return useSyncExternalStore(account.subscribe, account.state, account.state)
}
