import type { PhosphorApi } from '@phosphor/shared/ipc'
import { runningAgentsTurn, settledTurn } from './fixture-transcript'

type Push = (push: unknown) => void

declare global {
  interface Window {
    /** Push a scripted turn (`fixture-transcript.ts`) into the lane the page opened last. */
    scriptLane(turn: 'settled' | 'running-agents'): void
    /** Set before the page loads: every lane reports no models, as an unconfigured Host does. */
    laneWithoutModels?: boolean
  }
}

/**
 * Test-only, in the fixture entry: the layout specs script a transcript the fake pi cannot
 * produce (tools, a failure, Claude Code markers, delegations, Markdown). Events reach the
 * page exactly as the Host's pushes do; nothing else of the adapter changes.
 */
export function withLaneScript(api: PhosphorApi): PhosphorApi {
  const listeners = new Map<string, Set<Push>>()
  let last: string | undefined
  window.scriptLane = (turn) => {
    const events = turn === 'settled' ? settledTurn() : runningAgentsTurn()
    const lane = last && listeners.get(last)
    if (!lane) throw new Error('No open lane')
    for (const event of events) for (const listener of lane) listener({ kind: 'event', event })
  }
  return {
    ...api,
    onSessionPush(id, listener) {
      last = id
      const lane = listeners.get(id) ?? new Set<Push>()
      listeners.set(id, lane.add(listener as Push))
      const off = api.onSessionPush(id, listener)
      return () => {
        lane.delete(listener as Push)
        off()
      }
    },
    piCommand: ((id, command) =>
      window.laneWithoutModels && command.type === 'get_available_models'
        ? Promise.resolve({
            type: 'response',
            command: 'get_available_models',
            success: true,
            data: { models: [] },
          })
        : api.piCommand(id, command)) as PhosphorApi['piCommand'],
  }
}
