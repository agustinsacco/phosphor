import { useCallback, useState, useRef, useEffect } from 'react'
import { parseRemoteLaneKey } from '@phosphor/shared/remote-host'
import type { MobileClient } from '../data/mobile-client'
import type { Lane, Pane, LaneCommand } from '../ui/model'
import { changed } from './commands'
export function useLaneSurface(client: MobileClient) {
  const [route, setRoute] = useState<{ key: string; pane: Pane; item?: string }>(),
    active = useRef<typeof route>(undefined)
  const terminalSurface = useTerminalSurface(client, active)
  const clear = useRef(terminalSurface.clear)
  const watch = useCallback(
    (key: string, pane: Pane, item?: string) => {
      const ids = parseRemoteLaneKey(key)
      if (!ids) return
      const next = { key, pane, item }
      active.current = next
      setRoute(next)
      client.selectLane(ids.hostId, ids.laneId)
      return () => {
        if (active.current !== next) return
        active.current = undefined
        setRoute(undefined)
        // Pane transitions on one lane retain its stream (including request and PTY identity).
        queueMicrotask(() => {
          if (!active.current) {
            client.clearLane()
            clear.current()
          }
        })
      }
    },
    [client],
  )
  return { route, watch, ...terminalSurface }
}
function useTerminalSurface(
  client: MobileClient,
  active: React.RefObject<{ key: string; pane: Pane; item?: string } | undefined>,
) {
  const [term, setTerm] = useState<{
    key: string
    id: string
    token: string
    output: string
    ended: boolean
  }>()
  const stop = useRef<() => void>(undefined)
  useEffect(
    () => () => {
      stop.current?.()
    },
    [],
  )
  async function terminal(
    key: string,
    cmd: Extract<LaneCommand, { type: 'openTerminal' | 'terminalInput' }>,
    check: () => void,
  ) {
    const { hostId, laneId } = parseRemoteLaneKey(key) ?? changed()
    const token = client.getSnapshot().hosts.find((h) => h.id === hostId)?.view?.connectionToken
    if (!token || active.current?.key !== key || active.current.pane !== 'Terminal') changed()
    const api = client.resources.terminals
    if (cmd.type === 'terminalInput') {
      if (term?.id !== cmd.id || term.key !== key || term.token !== token || term.ended) changed()
      await api.write(cmd.id, cmd.input)
      return
    }
    const { ptyId: id } = await api.create(hostId, laneId, 80, 24)
    check()
    if (active.current?.key !== key) changed()
    stop.current?.()
    let extra = '',
      ended = false,
      attached = false
    const off = api.subscribe((channel, value) => {
      if (channel === `pty:exit:${id}`) ended = true
      else if (channel === `pty:data:${id}` && typeof value === 'string') {
        if (!attached) extra = (extra + value).slice(-64000)
        else setTerm((t) => (t?.id === id ? { ...t, output: (t.output + value).slice(-64000) } : t))
      } else return
      if (ended) setTerm((t) => (t?.id === id ? { ...t, ended: true } : t))
    })
    stop.current = off
    try {
      const { scrollback } = await api.attach(id)
      check()
      if (active.current?.key !== key) changed()
      attached = true
      setTerm({ key, id, token, ended, output: (scrollback + extra).slice(-64000) })
    } catch (e) {
      off()
      throw e
    }
  }
  const terminalRows = (lane: Lane, token: string | undefined) =>
    term && active.current?.key === lane.key && term.key === lane.key && term.token === token
      ? [
          {
            id: term.id,
            title: term.ended ? 'Terminal · exited' : 'Terminal',
            output: term.output,
            canInput: !term.ended && !!lane.commands?.includes('terminalInput'),
          },
        ]
      : undefined
  return {
    terminal,
    terminalRows,
    clear: () => {
      stop.current?.()
      setTerm(undefined)
    },
  }
}
