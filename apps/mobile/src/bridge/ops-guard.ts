import { parseOpsRunRequest } from '@phosphor/shared/host-protocol-ops'
import { OP_CATALOG } from '@phosphor/shared/ops-catalog'
import { REVIEW_ONLY } from '../native/approvals/review'

export type OpsGuardVerdict = { ok: true } | { ok: false; code: string; message: string }
/** The broker asks before every realm `invoke`; a refusal never reaches R or a Host. */
export interface OpsGuard {
  admitInvoke(channel: string, args: unknown[]): OpsGuardVerdict
}

export const PHONE_UNAVAILABLE = 'This isn’t available in the phone app.'

/** Writes a phone surface may run on a Host. Everything else that is not a read is refused. */
export const EXPO_REALM_WRITE_OPS: ReadonlySet<string> = new Set([
  'lane.rename',
  'lane.pin',
  'lane.marker',
  'lane.label',
  'lane.jump',
  'lane.markRead',
  'lane.stop',
  'lane.resume',
  'lane.archive',
  'lane.compact',
  'lane.autoCompaction',
  'lane.autoRetry',
  'lane.queueMode',
  'model.set',
  'thinking.set',
  'pr.track',
  'pr.hide',
  'pr.clear',
  'archive.restore',
  'archive.purge',
  'artifact.remove',
  'routine.run',
  'routine.cancel',
  'routine.skipNext',
  'routine.pauseAll',
  'routine.enable',
  'routine.disable',
  'routine.archive',
  'routine.delete',
  'sandbox.create',
  'sandbox.rename',
  'sandbox.delete',
  'folder.add',
  'folder.create',
  'folder.order',
  'folder.remove',
])
/** Reads that expose machine configuration, refused with the other configure paths. */
const REFUSED_READS = new Set(['config.read', 'settings.read'])

const refuse = (code: string, message: string): OpsGuardVerdict => ({ ok: false, code, message })
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** `ops:run` from the realm: remote target, plain request, a read or an allowlisted write. */
function admitOp(target: unknown, value: unknown): OpsGuardVerdict {
  if (!record(target) || target.kind !== 'remote' || typeof target.hostId !== 'string')
    return refuse('forbidden', PHONE_UNAVAILABLE)
  const request = parseOpsRunRequest(value)
  if (!request) return refuse('bad-request', 'Invalid agent op request.')
  if (request.op === 'confirm.approve' || request.op === 'confirm.deny')
    return refuse('forbidden', REVIEW_ONLY)
  // A surface never sets these: they carry another principal's confirmation or identity.
  if (request.confirm || request.actor || request.batch)
    return refuse('forbidden', PHONE_UNAVAILABLE)
  if (request.op.startsWith('brain.')) return refuse('forbidden', PHONE_UNAVAILABLE)
  const spec = OP_CATALOG.find((s) => s.name === request.op)
  if (!spec) return refuse('unsupported', 'Unknown agent operation.')
  const tier =
    typeof spec.tier === 'function' ? spec.tier(request.args, { self: false }) : spec.tier
  if (tier === 'read' ? REFUSED_READS.has(request.op) : !EXPO_REALM_WRITE_OPS.has(request.op))
    return refuse('forbidden', PHONE_UNAVAILABLE)
  return { ok: true }
}

/**
 * Default deny for every realm route to a decision: `confirm.approve` and `confirm.deny` (R
 * sends them as commands; the call form has no realm route), a dialog reply carrying
 * `confirmed`, and Brain. Other dialog replies reach the `ApprovalPort`, which refuses every
 * reply, cancellation included, to a confirm or select.
 */
export function createOpsGuard(): OpsGuard {
  return {
    admitInvoke(channel, args) {
      if (channel === 'ops:run') return admitOp(args[0], args[1])
      if (channel === 'pi:extensionUiResponse')
        return record(args[1]) && !Object.hasOwn(args[1], 'confirmed')
          ? { ok: true }
          : refuse('review-only', REVIEW_ONLY)
      if (channel.startsWith('hosts:brain') || channel.startsWith('brain:'))
        return refuse('forbidden', PHONE_UNAVAILABLE)
      return { ok: true }
    },
  }
}
