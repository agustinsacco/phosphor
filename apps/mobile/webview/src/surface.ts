import type { PhosphorApi } from '@phosphor/shared/ipc'

type Listener = (...args: never[]) => void

/**
 * Topics whose event is kept, the latest one only, while nothing listens: a lane tap the broker
 * delivers before the shell's mount installs its listener.
 */
const HELD_TOPICS = new Set(['openLane'])

/**
 * The realm's event fan-out. The first listener of a topic gets the parsed value itself,
 * each further one a clone, so no listener can change what another one sees. A held topic's
 * event with no listener goes to its next first listener, once, after that listener attached.
 */
export function createTopics() {
  const listeners = new Map<string, Set<Listener>>()
  const held = new Map<string, unknown[]>()
  /** Bumped by `clear`: a held event released before a revocation is not delivered after it. */
  let generation = 0
  function emit(topic: string, args: unknown[]): void {
    const set = listeners.get(topic)
    if (!set) {
      if (HELD_TOPICS.has(topic)) held.set(topic, args)
      return
    }
    let first = true
    for (const listener of [...set]) {
      const value = first ? args : structuredClone(args)
      first = false
      try {
        ;(listener as (...values: unknown[]) => void)(...value)
      } catch (error) {
        // One listener's bug stays visible but never costs the others (or the batch's ack).
        console.error(error)
      }
    }
  }
  return {
    on(topic: string, listener: Listener): () => void {
      let set = listeners.get(topic)
      if (!set) listeners.set(topic, (set = new Set()))
      set.add(listener)
      const kept = held.get(topic)
      if (kept) {
        held.delete(topic)
        const at = generation
        // After `on` returns, so the listener's owner has its unsubscribe first.
        queueMicrotask(() => {
          if (at === generation) emit(topic, kept)
        })
      }
      return () => {
        set.delete(listener)
        if (!set.size) listeners.delete(topic)
      }
    },
    emit,
    clear(): void {
      generation++
      listeners.clear()
      held.clear()
    },
  }
}
export type RealmTopics = ReturnType<typeof createTopics>

/** Never published to this realm (decisions.md: no terminal, configure or Desktop-only state). */
const silent = () => () => {}

/**
 * `window.phosphor` over the bridge: forwarded topics carry the broker's event names
 * (the remote adapter's own), the rest never fire. No `hostBrain`: Brain is not admitted.
 */
export function realmSurface(
  invoke: PhosphorApi['invoke'],
  topics: RealmTopics,
  platform: PhosphorApi['platform'],
): PhosphorApi {
  return {
    platform,
    invoke,
    piCommand: ((id, command) => invoke('pi:command', id, command)) as PhosphorApi['piCommand'],
    onSessionPush: (id, listener) => topics.on(`pi:event:${id}`, listener),
    onAccountChanged: (listener) => topics.on('account', listener),
    onMachinesChanged: (listener) => topics.on('machines', listener),
    onHostResourceChanged: (listener) => topics.on('hostResource', listener),
    onHostsChanged: (listener) => topics.on('hosts', listener),
    onHostAttention: (listener) => topics.on('attention', listener),
    onRoutinesChanged: (listener) => topics.on('routines', listener),
    onHostOpenLane: (listener) => topics.on('openLane', listener),
    onFileDownloadProgress: (listener) => topics.on('file-download', listener),
    onOpsChanged: (listener) => topics.on('ops', listener),
    onPiCommandsChanged: silent,
    onSessionsChanged: silent,
    onFsChanged: silent,
    onPackagesJobOutput: silent,
    onPackagesJobExit: silent,
    onPtyData: silent,
    onPtyExit: silent,
    onPtyStatus: silent,
    onUpdateEvent: silent,
    onMcpAuthState: silent,
    onPiLoginState: silent,
    onClaudeLoginState: silent,
    onVoiceStatus: silent,
    onLocalMachineChanged: silent,
    pathForFile: () => '',
    spellingSuggestions: () => null,
  }
}
