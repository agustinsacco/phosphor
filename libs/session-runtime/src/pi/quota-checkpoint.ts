import type { SessionPush } from '@shared/models'
import type { LiveSession } from './session-registry'
import { probeLaneLiveness } from './lane-reload'

/** Native steering is advisory. Do not use abort, queue draining, a follow-up prompt,
 * or compaction as a substitute when pi refuses or consumes the request. */
const REQUEST =
  'Phosphor quota checkpoint: finish any active tool and wait for dependent children. Record completed work, unresolved or uncertain actions, and the next safe step in this transcript. Do not repeat a tool call or start more work. If the task is complete, say so. Then yield.'

/** The execution machine's per-transcript checkpoint opt-in, and what follows a clean settle. */
export interface QuotaCheckpointPolicy {
  enabled: (file: string) => boolean
  /**
   * Called once, after the requested checkpoint settled without an abort and pi
   * reported no running turn or sub-agent work. `quiet` stays true until the lane
   * starts another run (stopping it does not), so a move checks it right before
   * and after it stops the lane. `say` reaches the lane while it still runs.
   * Resolves to the closing notice, or null for the default one.
   */
  handoff?: (
    file: string,
    quiet: () => boolean,
    say: (message: string) => void,
  ) => Promise<string | null>
}

const SETTLED = 'Lane settled. Check what was saved before switching accounts.'
const LIVE =
  'Lane settled, but a turn or sub-agent work is still live. The account was not switched.'

export function quotaCheckpoint(
  session: LiveSession,
  policy: QuotaCheckpointPolicy,
  emit: (push: SessionPush) => void,
) {
  let attempted = false
  let pending = false
  let quiet = false
  const notice = (message: string) =>
    emit({
      kind: 'extension-ui',
      request: {
        type: 'extension_ui_request',
        id: `checkpoint:${session.sessionId}`,
        method: 'notify',
        notifyType: 'info',
        message,
      },
    })
  const settled = async (file: string): Promise<string> => {
    if (!policy.handoff) return SETTLED
    if ((await probeLaneLiveness(session.client)) !== 'idle' || !quiet) return LIVE
    return (await policy.handoff(file, () => quiet, notice)) ?? SETTLED
  }
  session.client.on('event', (event) => {
    if (event.type === 'agent_start') quiet = false
    if (!pending || event.type !== 'agent_settled') return
    pending = false
    const file = session.client.sessionFile
    if (event.aborted || !file)
      return notice('Run aborted. Review the transcript before continuing.')
    quiet = true
    settled(file).then(notice, () => notice('The account switch failed. Review the lane.'))
  })
  session.client.on('exit', () => {
    pending = false
  })
  return () => {
    const file = session.client.sessionFile
    if (attempted || !file || !session.client.alive) return
    // One policy lookup per high-usage episode is handled by the caller. Once a steer
    // is dispatched its outcome can be uncertain. Never send it a second time.
    if (!policy.enabled(file)) return
    attempted = pending = true
    void session.client
      .request({ type: 'steer', message: REQUEST })
      .then((result) => {
        if (!pending) return
        if (result.success && result.data?.disposition === 'queued')
          notice('Checkpoint requested. Waiting for pi to settle; no tools will be interrupted.')
        else {
          pending = false
          notice('Checkpoint was not queued. Check the lane before taking action.')
        }
      })
      .catch(() => {
        if (!pending) return
        pending = false
        notice('Checkpoint delivery is unconfirmed. No retry was sent.')
      })
  }
}
