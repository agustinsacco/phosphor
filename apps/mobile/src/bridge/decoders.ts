import { laneOperation } from '@phosphor/host-client/lane-ops'
import type { RpcCommand } from '@phosphor/shared/rpc'

/**
 * Runtime argument checks for realm invokes: arity and shape, before the trusted adapter. The
 * adapter's handlers revalidate their own inputs; these keep the hostile-realm surface small.
 */
export type ArgDecoder = (args: readonly unknown[]) => boolean
type Check = (value: unknown) => boolean

const STRING_MAX = 4096
export const str =
  (max = STRING_MAX): Check =>
  (v) =>
    typeof v === 'string' && v.length <= max
/** A Host, lane, session or record id: non-empty and short. */
export const key: Check = (v) => typeof v === 'string' && v.length > 0 && v.length <= 256
export const bool: Check = (v) => typeof v === 'boolean'
export const num: Check = (v) => typeof v === 'number' && Number.isFinite(v)
export const record: Check = (v) => typeof v === 'object' && v !== null && !Array.isArray(v)
export const opt =
  (check: Check): Check =>
  (v) =>
    v === undefined || v === null || check(v)
export const list =
  (check: Check, max: number): Check =>
  (v) =>
    Array.isArray(v) && v.length <= max && v.every(check)
export const nullable =
  (check: Check): Check =>
  (v) =>
    v === null || check(v)

/** Exactly these positions; trailing optional checks accept a missing argument. */
export function args(...checks: Check[]): ArgDecoder {
  return (values) => values.length <= checks.length && checks.every((check, i) => check(values[i]))
}
export const none: ArgDecoder = (values) => values.length === 0

/** A remote lane target from the IPC contract (`HostTarget` with kind remote). */
const remoteTarget: Check = (v) =>
  record(v) &&
  (v as { kind?: unknown }).kind === 'remote' &&
  key((v as { hostId?: unknown }).hostId)

/** Shell commands (`!cmd`) are a terminal: refused under decisions Q1/Q5. */
export const BASH_REFUSED = 'Shell commands aren’t available in the phone app.'

/** `[handle, RpcCommand]` limited to the remote lane allowlist, without `bash`. */
export const piCommand: ArgDecoder = (values) => {
  if (values.length !== 2 || !key(values[0]) || !record(values[1])) return false
  const command = values[1] as RpcCommand
  return (
    typeof command.type === 'string' && command.type !== 'bash' && laneOperation(command) !== null
  )
}
export const isBashCommand = (values: readonly unknown[]) =>
  record(values[1]) && (values[1] as { type?: unknown }).type === 'bash'

/** `ops:run` is `[HostTarget{kind:'remote'}, OpsRunRequest]`; the ops guard judges the op. */
export const opsRun = args(remoteTarget, record)
/** `pi:extensionUiResponse` carries an id; the approval port reviews every reply. */
export const extensionUiResponse = args(key, (v) => record(v) && key((v as { id?: unknown }).id))
/** `{hostId, laneId}` or null. */
export const focusTarget = args(
  nullable((v) => record(v) && key((v as Record<string, unknown>).hostId)),
)
/** Composer attachments: `[{name, mime, data}]` by the shared attachment cap. */
export const attachments = (max: number) =>
  args(
    key,
    list((v) => {
      if (!record(v)) return false
      const file = v as Record<string, unknown>
      return str(1024)(file.name) && str(256)(file.mime) && typeof file.data === 'string'
    }, max),
  )
