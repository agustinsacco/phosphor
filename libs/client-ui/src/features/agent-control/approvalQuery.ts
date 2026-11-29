import { useEffect, useMemo } from 'react'
import { create } from 'zustand'
import type { ConfirmInfo } from '@phosphor/shared/ops'
import { useRemoteLanesStore } from '@/stores/remoteLanes'
import { machineEventKey, pendingConfirms } from './agentOps'

/** A machine to read pending approvals from, on one connection to it. */
export interface ApprovalSource {
  machine: string
  /** The connection the list was read on; another connection never shows it. */
  connection: string
}

/** One machine's pending approvals, as Home and Settings → Agent both show them. */
export interface HeldApprovals {
  /** The last good list; null until one read succeeds on this connection. */
  asks: ConfirmInfo[] | null
  /** The last read failed: the list (if any) is the one before it. */
  error: unknown
}

interface HeldOnConnection extends HeldApprovals {
  connection: string
}

const NONE: HeldApprovals = Object.freeze({ asks: null, error: null })
const usePendingApprovalsStore = create<{ byMachine: Record<string, HeldOnConnection> }>(() => ({
  byMachine: {},
}))
const reads: Record<string, number> = {}

function hold(machine: string, next: HeldOnConnection): void {
  usePendingApprovalsStore.setState((s) => ({ byMachine: { ...s.byMachine, [machine]: next } }))
}

/**
 * Read one machine's pending asks again. A failed read keeps the last good list on the
 * same connection; out-of-order replies are dropped. An ask past its expiry is not listed.
 */
export function refreshPendingApprovals({ machine, connection }: ApprovalSource): void {
  const id = (reads[machine] = (reads[machine] ?? 0) + 1)
  pendingConfirms(machine).then(
    (asks) => {
      if (reads[machine] !== id) return
      const now = Date.now()
      hold(machine, { connection, asks: asks.filter((a) => a.expiresAt > now), error: null })
    },
    (error: unknown) => {
      if (reads[machine] !== id) return
      const held = usePendingApprovalsStore.getState().byMachine[machine]
      const asks = held?.connection === connection ? held.asks : null
      hold(machine, { connection, asks, error })
    },
  )
}

/** The pending approvals each source holds, read on its own connection only. */
export function useHeldApprovals(sources: readonly ApprovalSource[]): HeldApprovals[] {
  const byMachine = usePendingApprovalsStore((s) => s.byMachine)
  return useMemo(
    () =>
      sources.map(({ machine, connection }) => {
        const held = byMachine[machine]
        return held?.connection === connection ? held : NONE
      }),
    [byMachine, sources],
  )
}

/**
 * The one pending-approval query: reads each source now, on focus, on an approvals change
 * that machine announces, when This Mac's service is ready again, and every 30 s while
 * `poll`. A reconnect is a new connection, so it reads again. Reads only, never a write.
 */
export function usePendingApprovals(
  sources: readonly ApprovalSource[],
  poll: boolean,
): HeldApprovals[] {
  const key = sources.map((s) => `${s.machine}\n${s.connection}`).join('\0')
  useEffect(() => {
    const listed = key ? key.split('\0').map((s) => s.split('\n')) : []
    const all = listed.map(([machine = '', connection = '']) => ({ machine, connection }))
    const refreshAll = (): void => all.forEach(refreshPendingApprovals)
    refreshAll()
    const unsubscribe = window.phosphor?.onOpsChanged?.((e) => {
      if (e.kind !== 'confirm') return
      all.filter((s) => machineEventKey(s.machine) === e.machine).forEach(refreshPendingApprovals)
    })
    const local = all.find((s) => s.machine === 'local')
    const reconnect = local
      ? window.phosphor?.onLocalMachineChanged?.((s) => {
          if (s.service === 'ready') refreshPendingApprovals(local)
        })
      : undefined
    window.addEventListener('focus', refreshAll)
    const interval = poll ? window.setInterval(refreshAll, 30_000) : undefined
    return () => {
      unsubscribe?.()
      reconnect?.()
      window.removeEventListener('focus', refreshAll)
      window.clearInterval(interval)
    }
  }, [key, poll])
  return useHeldApprovals(sources)
}

/** Every Host whose agent-control ops this device reaches now, on its current connection. */
export function useApprovalHosts(): ApprovalSource[] {
  const key = useRemoteLanesStore((s) =>
    Object.entries(s.hosts)
      .filter(([, host]) => host.ops && host.state === 'ready')
      .map(([machine, host]) => `${machine}\n${host.connectionToken ?? 'ready'}`)
      .join('\0'),
  )
  return useMemo(
    () =>
      key
        ? key.split('\0').map((s) => {
            const [machine = '', connection = ''] = s.split('\n')
            return { machine, connection }
          })
        : [],
    [key],
  )
}

/**
 * A machine's own ask. `pendingConfirms` already leaves out a lane's asks: those show
 * once, as their lane needing input.
 */
export interface MachineAsk {
  source: ApprovalSource
  info: ConfirmInfo
}

/** Machine asks across sources, and whether any list is stale (its last read failed). */
export interface MachineAskList {
  asks: MachineAsk[]
  stale: boolean
}

export function machineAsks(
  sources: readonly ApprovalSource[],
  held: readonly HeldApprovals[],
): MachineAskList {
  const asks = sources.flatMap((source, i) =>
    (held[i]?.asks ?? []).map((info) => ({ source, info })),
  )
  return { asks, stale: held.some((h) => h.error != null) }
}

/** Home's query: every reachable Host's machine asks, read every 30 s while it shows. */
export function useHomeMachineAsks(): MachineAskList {
  const sources = useApprovalHosts()
  const held = usePendingApprovals(sources, true)
  return useMemo(() => machineAsks(sources, held), [sources, held])
}

/** How many machine asks the last reads hold, for the Home tab's badge. Reads nothing. */
export function useMachineAskCount(): number {
  const sources = useApprovalHosts()
  const held = useHeldApprovals(sources)
  return machineAsks(sources, held).asks.length
}
