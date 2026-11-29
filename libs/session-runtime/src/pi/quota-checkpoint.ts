import type { SessionPush } from '@shared/models'
import type { LiveSession } from './session-registry'

/** Native steering is advisory. Do not use abort, queue draining, a follow-up prompt,
 * or compaction as a substitute when pi refuses or consumes the request. */
const REQUEST =
  'Phosphor quota checkpoint: finish any active tool and wait for dependent children. Record completed work, unresolved or uncertain actions, and the next safe step in this transcript. Do not repeat a tool call or start more work. If the task is complete, say so. Then yield.'

export function quotaCheckpoint(
  session: LiveSession,
  enabled: (file: string) => boolean,
  emit: (push: SessionPush) => void,
) {
  let attempted = false
  let pending = false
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
  session.client.on('event', (event) => {
    if (!pending || event.type !== 'agent_settled') return
    pending = false
    notice(
      event.aborted
        ? 'Run aborted. Review the transcript before continuing.'
        : 'Lane settled. Check what was saved before switching accounts.',
    )
  })
  session.client.on('exit', () => {
    pending = false
  })
  return () => {
    const file = session.client.sessionFile
    if (attempted || !file || !session.client.alive) return
    // One policy lookup per high-usage episode is handled by the caller. Once a steer
    // is dispatched its outcome can be uncertain. Never send it a second time.
    if (!enabled(file)) return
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
