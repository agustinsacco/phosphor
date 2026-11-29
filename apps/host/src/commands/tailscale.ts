import { EXIT } from '../checks'
import { loadHostConfig } from '../config/load'
import type { HostConfigV1 } from '../config/schema'
import { acquireTailscaleLock } from '../control/lock'
import {
  inspectTailscale,
  routeMessage,
  successfulProbe,
  tailscaleMessage,
  tailscaleOptions,
  tailscalePorts,
} from '../machine/tailscale'
import type { DoctorContext } from './doctor'

export type TailscaleAction = 'status' | 'enable' | 'disable'
export const isTailscaleAction = (value: unknown): value is TailscaleAction =>
  value === 'status' || value === 'enable' || value === 'disable'

export async function runTailscale(
  context: Pick<DoctorContext, 'configPath' | 'uid' | 'env' | 'platform'>,
  action: TailscaleAction,
  ports = tailscalePorts,
  options: {
    /** The running listener's port, rather than `api.port` on disk. */ port?: number
  } = {},
): Promise<{ exitCode: number; message: string }> {
  const loaded = await loadHostConfig(context.configPath, context.uid)
  if (!loaded.ok)
    return {
      exitCode: EXIT.config,
      message: 'Config is not usable. Run phosphor setup to check it.',
    }
  const config =
    options.port === undefined
      ? loaded.config
      : { ...loaded.config, api: { ...loaded.config.api, port: options.port } }
  if (action === 'status') return changeRoute(context, config, action, ports)
  let release: () => Promise<void>
  try {
    release = await acquireTailscaleLock(context.configPath, context.uid)
  } catch (error) {
    return {
      exitCode: EXIT.tempfail,
      message: error instanceof Error ? error.message : 'Tailscale lock failed.',
    }
  }
  try {
    // Inspected under the lock, right before the write, so no other Phosphor change interleaves.
    return await changeRoute(context, config, action, ports)
  } finally {
    await release()
  }
}

async function changeRoute(
  context: Pick<DoctorContext, 'env' | 'platform'>,
  config: HostConfigV1,
  action: TailscaleAction,
  ports: typeof tailscalePorts,
): Promise<{ exitCode: number; message: string }> {
  const inspect = () => inspectTailscale(config, context.env, context.platform, ports)
  const found = await inspect()
  const { state, port, executable, name } = found
  const unusableName =
    'Tailscale did not report a usable .ts.net name for this machine; check tailscale status.'
  if (action === 'status')
    return {
      exitCode: state === 'ours' && name !== null ? EXIT.ok : EXIT.unavailable,
      message:
        `Tailscale serve: ${state}\nEndpoint: ${found.endpoint ?? 'null'}\n` +
        (found.readiness !== 'ok'
          ? tailscaleMessage(found.readiness)
          : name === null
            ? unusableName
            : routeMessage(state, port)),
    }
  if (state === 'other' || state === 'funnel')
    return { exitCode: EXIT.config, message: routeMessage(state, port) }
  if (!executable || found.readiness !== 'ok')
    return { exitCode: EXIT.unavailable, message: tailscaleMessage(found.readiness) }
  if (name === null) return { exitCode: EXIT.unavailable, message: unusableName }
  if (state === 'unknown') return { exitCode: EXIT.unavailable, message: routeMessage(state, port) }
  if ((action === 'enable' && state === 'ours') || (action === 'disable' && state === 'absent'))
    return {
      exitCode: EXIT.ok,
      message: `Tailscale serve: ${state}. Already ${action === 'enable' ? 'enabled' : 'disabled'}.`,
    }
  const args =
    action === 'enable'
      ? ['serve', '--bg', `--https=${port}`, `http://127.0.0.1:${port}`]
      : ['serve', `--https=${port}`, 'off']
  const run = await ports.probe(
    executable,
    args,
    tailscaleOptions(config, context.env, context.platform),
  )
  if (!successfulProbe(run))
    return {
      exitCode: EXIT.tempfail,
      message:
        'Tailscale serve could not be changed.' +
        (context.platform === 'linux'
          ? '\nOne-time fix on Linux:\nsudo tailscale set --operator=$USER\nThen run phosphor setup.'
          : ''),
    }
  const after = await inspect()
  const expected = action === 'enable' ? 'ours' : 'absent'
  if (after.state !== expected)
    return {
      exitCode: EXIT.tempfail,
      message: `Tailscale serve change could not be verified. ${routeMessage(after.state, port)}`,
    }
  return { exitCode: EXIT.ok, message: `Tailscale serve: ${after.state}.` }
}
