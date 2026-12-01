import { useEffect, useRef, useState } from 'react'
import type { ContextMenuItem } from '@/components/ContextMenu'
import { useBrain } from '@/features/brain/useBrain'
import { usePlatform } from '@/platform/Platform'
import { useRemoteLanesStore } from '@/stores/remoteLanes'
import type { HostLaneView, IpcInvokeMap } from '@shared/ipc'
import { laneActions, type LaneActionContext, type LaneActionHandlers } from './laneActions'
import { laneBrainActions } from './useLaneBrainActions'
import { useHostLaneBrainMenu } from './useHostLaneBrainMenu'

type ServiceLaneSession = IpcInvokeMap['app:serviceLaneSession']['result']

/**
 * A Host row's Brain entries. This Mac's own service lanes belong to Desktop's Brain while
 * Desktop has one; every other Host lane, and This Mac's once Brain has moved to its service,
 * asks that Host's Brain.
 */
export function useLaneBrainMenu(hostId: string, lane: HostLaneView, title: string) {
  const host = useHostLaneBrainMenu(hostId, lane.laneId, title)
  const service = useServiceLaneBrainMenu(hostId, lane, title)
  return service.applies ? service : host
}

/**
 * A lane on This Mac's service in Desktop's Brain: the same items as an in-app lane, read and
 * queued through Desktop's Brain IPC. Nothing is read for the list; each menu open asks main once
 * for the lane's saved pi session and shows **Checking Brain…** until the first answer arrives.
 */
export function useServiceLaneBrainMenu(hostId: string, lane: HostLaneView, title: string) {
  const status = useBrain((s) => s.status)
  const { localBrain } = usePlatform()
  const local = useRemoteLanesStore((s) => s.hosts[hostId]?.local === true)
  const applies = local && localBrain
  const lookup = useSessionLookup(lane.laneId, applies && !!status?.prefs.enabled)
  const session = lookup.session
  const brain = session
    ? laneBrainActions(
        status,
        localBrain,
        { sessionId: session.sessionId, path: session.sessionPath, cwd: lane.cwd },
        title,
      )
    : { context: {}, handlers: {} }
  const checking = lookup.pending && session === undefined
  const items = (
    context: LaneActionContext,
    handlers: LaneActionHandlers,
    order: ContextMenuItem[],
  ): ContextMenuItem[] => [
    ...laneActions({ ...context, ...brain.context }, { ...handlers, ...brain.handlers }, order),
    ...(checking ? [{ label: 'Checking Brain…', disabled: true, onClick: () => {} }] : []),
  ]
  return {
    applies,
    items,
    dialog: null,
    onMenuOpen: lookup.onMenuOpen,
    /** Rebuilds an open menu when the session arrives or Desktop's Brain state for it changes. */
    revision: JSON.stringify([checking, session?.sessionPath ?? null, brain.context]),
  }
}

/** The lane's saved session as main last named it; undefined until a menu open first asks. */
function useSessionLookup(laneId: string, enabled: boolean) {
  const [found, setFound] = useState<{ laneId: string; session: ServiceLaneSession }>()
  const [pending, setPending] = useState(false)
  const serial = useRef(0)
  useEffect(
    () => () => {
      serial.current++
    },
    [],
  )
  const onMenuOpen = (): void => {
    const asked = ++serial.current
    if (!enabled) return setPending(false)
    setPending(true)
    const settle = (session?: ServiceLaneSession) => {
      if (serial.current !== asked) return
      if (session !== undefined) setFound({ laneId, session })
      setPending(false)
    }
    // A failed lookup offers nothing; the next open asks again.
    window.phosphor.invoke('app:serviceLaneSession', laneId).then(settle, () => settle())
  }
  return {
    session: enabled && found?.laneId === laneId ? found.session : undefined,
    pending: enabled && pending,
    onMenuOpen,
  }
}
