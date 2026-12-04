import { useEffect, useState } from 'react'
import { create } from 'zustand'
import { machineCandidate, moveTargets, viewCandidate, type MoveTarget } from '@/lib/claudeGateway'
import { readHostProviders } from '@/stores/hostProvidersCache'
import type { StartAccountSource } from './StartAccountPicker'

export const CLAUDE_CLI_PROVIDER = 'pi-claude-cli'

/**
 * Each unsent draft's one-time starting account. Memory only: a restart or a
 * sent lane forgets it, so the choice never becomes a silent default.
 */
const useStartAccountStore = create<{
  byDraft: Record<string, string>
  set: (draftKey: string, accountId: string | undefined) => void
}>((set) => ({
  byDraft: {},
  set: (draftKey, accountId) =>
    set((s) => {
      const byDraft = { ...s.byDraft }
      if (accountId === undefined) delete byDraft[draftKey]
      else byDraft[draftKey] = accountId
      return { byDraft }
    }),
}))

/** The account to send with this draft's start, then forgotten. */
export function takeStartAccount(draftKey: string): string | undefined {
  const accountId = useStartAccountStore.getState().byDraft[draftKey]
  useStartAccountStore.getState().set(draftKey, undefined)
  return accountId
}

/** Held accounts are refused at spawn for a starting choice, so they are not offered. */
const startable = (targets: MoveTarget[]): MoveTarget[] => targets.filter((t) => !t.held)

/** This Mac's signed-in accounts, from main's cached view: no usage probe. */
export const localStartTargets = async (): Promise<MoveTarget[]> =>
  startable(
    moveTargets(
      (await window.phosphor.invoke('claude:accounts')).views.map(viewCandidate),
      undefined,
    ),
  )

/** A Host's signed-in accounts, or null when it cannot honour a starting account. */
export async function hostStartTargets(hostId: string): Promise<MoveTarget[] | null> {
  const providers = await readHostProviders(hostId)
  if (providers.startAccount !== true) return null
  return startable(moveTargets(providers.accounts.map(machineCandidate), undefined))
}

/**
 * The account chip's source for one draft. Accounts are read once per enable
 * (a Claude model chosen), and a failed read shows no chip rather than a guess.
 * Choosing a model off Claude drops the choice, so it is never sent with one.
 */
export function useStartAccounts(
  draftKey: string,
  testIdPrefix: StartAccountSource['testIdPrefix'],
  load: (() => Promise<MoveTarget[] | null>) | null,
): StartAccountSource {
  const value = useStartAccountStore((s) => s.byDraft[draftKey])
  const [targets, setTargets] = useState<MoveTarget[] | null>(null)
  useEffect(() => {
    setTargets(null)
    if (!load) {
      useStartAccountStore.getState().set(draftKey, undefined)
      return
    }
    let current = true
    load().then(
      (next) => current && setTargets(next),
      () => current && setTargets(null),
    )
    return () => {
      current = false
    }
  }, [draftKey, load])
  return {
    testIdPrefix,
    targets,
    value: targets?.some((t) => t.id === value) ? value : undefined,
    choose: (accountId) => useStartAccountStore.getState().set(draftKey, accountId),
  }
}
