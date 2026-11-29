import type { IpcInvokeChannel, IpcInvokeMap, PhosphorApi } from '@phosphor/shared/ipc'
import { IPC_WEB, type WebSupportedChannel } from '@phosphor/shared/ipc-web'
import type { RemoteLanes } from '@phosphor/host-client/remote-lanes'
import type { RemoteControl } from './control-port'
import type { BrowserHosts } from './hosts'
import type { BrowserHandlers } from './handlers'
import { captureCompletionFence } from './completion-fence'
import { OWNER_DRAFT_CHANNELS } from './drafts'

/** A failed `pi:command` answers as pi would, so the chat shows it. */
function piFailure(args: unknown[], error: string) {
  const command = args[1] as IpcInvokeMap['pi:command']['args'][1]
  return { type: 'response', command: command.type, id: command.id, success: false, error }
}
export function createInvoke(
  control: RemoteControl,
  hosts: BrowserHosts,
  lanes: RemoteLanes,
  handlers: BrowserHandlers,
  stopped: () => boolean,
): PhosphorApi['invoke'] {
  return async function invoke<C extends IpcInvokeChannel>(
    channel: C,
    ...args: IpcInvokeMap[C]['args']
  ): Promise<IpcInvokeMap[C]['result']> {
    if (stopped()) throw new Error('Browser adapter disposed.')
    const classification = Object.hasOwn(IPC_WEB, channel) ? IPC_WEB[channel] : undefined
    if (!classification || classification.kind === 'unsupported')
      throw new Error(classification?.reason ?? 'Unknown browser IPC channel.')
    const epoch = control.generation(),
      transportCurrent = captureCompletionFence(channel, args, hosts.snapshot, lanes.list(1))
    // This single dispatch cast bridges TypeScript's generic indexed tuple intersection.
    const handler = handlers[channel as WebSupportedChannel] as (
      ...args: IpcInvokeMap[C]['args']
    ) => IpcInvokeMap[C]['result'] | Promise<IpcInvokeMap[C]['result']>
    let result: IpcInvokeMap[C]['result']
    try {
      result = await handler(...args)
    } catch (error) {
      if (channel !== 'pi:command') throw error
      return piFailure(args, 'Remote lane unavailable.') as IpcInvokeMap[C]['result']
    }
    if (OWNER_DRAFT_CHANNELS.has(channel) && (stopped() || epoch !== control.generation()))
      throw new Error('Draft owner changed.')
    if (channel.startsWith('control:') && (stopped() || epoch !== control.generation())) {
      if (result && typeof result === 'object' && 'ok' in result && result.ok === false)
        return result
      return {
        ok: false,
        error: { code: 'signed-out', message: 'Account changed.' },
      } as IpcInvokeMap[C]['result']
    }
    const remote =
      classification.kind === 'remote-supported' &&
      !channel.startsWith('account:') &&
      !channel.startsWith('control:') &&
      // Both replace the Host connection on purpose: the new one is the result.
      channel !== 'hosts:reconnect' &&
      channel !== 'hosts:settingsAccess'
    if (remote && (stopped() || epoch !== control.generation() || !transportCurrent())) {
      if (channel === 'pi:command')
        return piFailure(
          args,
          'Remote connection changed. Refresh before retrying.',
        ) as IpcInvokeMap[C]['result']
      throw new Error('Remote connection changed. Refresh before retrying.')
    }
    return result
  }
}
