import type { IpcInvokeChannel, PhosphorApi } from '@phosphor/shared/ipc'
import { bytesToBase64 } from '@phosphor/shared/base64'
import { SIGN_IN_FIRST, expoAdmission } from './channels'
import { BASH_REFUSED, isBashCommand } from './decoders'
import type { BrokerDeviceEffects } from './device-effects'
import { NOT_SENT, type InvokeOutcome } from './realm-link'
import { admits, type BrokerPhase } from './state'

/** Agreed with APPROVALS: `createOpsGuard()` in `./ops-guard` returns this shape. */
export type OpsGuard = {
  admitInvoke(
    channel: string,
    args: unknown[],
  ): { ok: true } | { ok: false; code: string; message: string }
}

export const INVALID_ARGUMENTS = 'This request isn’t valid.'
export const UNCONFIGURED = 'This build is missing its Phosphor configuration.'

export interface RouterPorts {
  phase(): BrokerPhase
  active(): boolean
  /** Resolves once the vault restore settled (STATE.md T1). */
  restored(): Promise<void>
  api(): PhosphorApi | null
  opsGuard: OpsGuard
  cancelSignIn(): void
  device: Pick<BrokerDeviceEffects, 'takePreview'> | null
}

const error = (message: string): InvokeOutcome => ({ status: 'error', message })
const ok = (value: unknown): InvokeOutcome => ({ status: 'ok', value })
/** Only account and device-local rows work while backgrounded or offline. */
const local = (channel: string) => channel.startsWith('app:') || channel.startsWith('account:')
const unconfiguredView = { account: { status: 'signed-out', error: UNCONFIGURED } }

/** A preview's bytes leave Hermes once, for the realm to make its own Blob URL. */
function previewValue(device: RouterPorts['device'], token: unknown): InvokeOutcome {
  const preview = device?.takePreview(token)
  if (!preview) return error('Preview unavailable.')
  return ok({ mime: preview.mime, data: bytesToBase64(preview.bytes) })
}

/** Contract §1: admission by row, phase and decoder; the ops guard; then the adapter. */
export function createInvokeRouter(ports: RouterPorts) {
  async function guarded(channel: string, args: unknown[]): Promise<InvokeOutcome | null> {
    const row = expoAdmission(channel)
    if (row.kind === 'refuse') return error(row.reason)
    if (row.kind === 'realm') return error('Served by the phone app’s page.')
    if (ports.phase() === 'restoring') await ports.restored()
    if (!admits(ports.phase(), row.phase)) return error(SIGN_IN_FIRST)
    if (channel === 'pi:command' && isBashCommand(args)) return error(BASH_REFUSED)
    if (!row.decode(args)) return error(INVALID_ARGUMENTS)
    const guard = ports.opsGuard.admitInvoke(channel, args)
    if (!guard.ok)
      return channel === 'ops:run'
        ? ok({ status: 'denied', code: guard.code, text: guard.message })
        : error(guard.message)
    if (!ports.active() && !local(channel)) return { status: 'not-sent', message: NOT_SENT }
    return null
  }
  /** `live` is false once a fence voided the call: checked right before any side effect. */
  return async function invoke(
    channel: string,
    args: unknown[],
    dispatched: () => void,
    live: () => boolean = () => true,
  ): Promise<InvokeOutcome> {
    const api = ports.api()
    if (!api) {
      if (channel === 'account:get' || channel === 'account:signIn') return ok(unconfiguredView)
      return error(UNCONFIGURED)
    }
    const refused = await guarded(channel, args)
    if (refused) return refused
    if (!live()) return { status: 'not-sent', message: NOT_SENT }
    if (expoAdmission(channel).kind === 'broker') {
      ports.cancelSignIn()
      return ok(null)
    }
    dispatched()
    const call = api.invoke as (c: IpcInvokeChannel, ...a: unknown[]) => Promise<unknown>
    const value = await call(channel as IpcInvokeChannel, ...args)
    return channel === 'hosts:filePreviewUrl' ? previewValue(ports.device, value) : ok(value)
  }
}
