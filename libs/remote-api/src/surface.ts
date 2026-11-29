import type { PhosphorApi } from '@phosphor/shared/ipc'
import type { RemoteWindow } from '@phosphor/host-client/remote-lanes'
import type { RemoteControl } from './control-port'
import type { createBrowserEvents } from './events'

/** The tab is window 1; it is gone once the page is disposed or its account changes. */
export function tabWindow(
  control: RemoteControl,
  events: ReturnType<typeof createBrowserEvents>,
  stopped: () => boolean,
): RemoteWindow {
  const epoch = control.generation()
  const current = () => !stopped() && epoch === control.generation()
  return {
    id: 1,
    destroyed: () => !current(),
    send: (channel, push) => {
      if (current()) events.emit(channel, push)
    },
  }
}
/** Desktop's native hooks, which a page answers with nothing. */
const NATIVE_ONLY = {
  pathForFile: () => '',
  spellingSuggestions: () => null,
} satisfies Partial<PhosphorApi>
/** The `window.phosphor` surface over the adapter's invoke and events. */
export function browserSurface(
  invoke: PhosphorApi['invoke'],
  events: ReturnType<typeof createBrowserEvents>,
  platform: PhosphorApi['platform'],
  brain: NonNullable<PhosphorApi['hostBrain']>,
): PhosphorApi {
  return {
    platform,
    invoke,
    hostBrain: brain,
    piCommand: ((id, command) => invoke('pi:command', id, command)) as PhosphorApi['piCommand'],
    onSessionPush: (id, listener) => events.on(`pi:event:${id}`, listener),
    onAccountChanged: (listener) => events.on('account', listener),
    onMachinesChanged: (listener) => events.on('machines', listener),
    onHostResourceChanged: (listener) => events.on('hostResource', listener),
    onHostsChanged: (listener) => events.on('hosts', listener),
    onHostAttention: (listener) => events.on('attention', listener),
    onRoutinesChanged: (listener) => events.on('routines', listener),
    onHostOpenLane: (listener) => events.on('openLane', listener),
    onPiCommandsChanged: (listener) => events.on('commands', listener),
    onSessionsChanged: (listener) => events.on('sessions', listener),
    onFsChanged: (listener) => events.on('files', listener),
    onPackagesJobOutput: (id, listener) => events.on(`package-output:${id}`, listener),
    onPackagesJobExit: (id, listener) => events.on(`package-exit:${id}`, listener),
    onPtyData: (id, listener) => events.on(`pty-data:${id}`, listener),
    onPtyExit: (id, listener) => events.on(`pty-exit:${id}`, listener),
    onPtyStatus: (listener) => events.on('pty-status', listener),
    onUpdateEvent: (listener) => events.on('updates', listener),
    onMcpAuthState: (listener) => events.on('mcp', listener),
    onPiLoginState: (listener) => events.on('pi-login', listener),
    onClaudeLoginState: (listener) => events.on('claude-login', listener),
    onVoiceStatus: (listener) => events.on('voice', listener),
    onFileDownloadProgress: (listener) => events.on('file-download', listener),
    onOpsChanged: (listener) => events.on('ops', listener),
    // The browser has no This Mac: nothing is ever pushed here.
    onLocalMachineChanged: (listener) => events.on('local-machine', listener),
    ...NATIVE_ONLY,
  }
}
