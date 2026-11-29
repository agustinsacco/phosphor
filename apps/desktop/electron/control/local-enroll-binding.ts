import { Notification } from 'electron'
import { onRemoteAccountChange, remoteAccountUserId } from './runtime'
import { broadcast } from '../broadcast'
import type { createHostManager } from '../hosts/manager'
import { piStubPath } from '../pi/stub'
import { getLocalEnrolledId, setLocalEnrolledId } from '../prefs/backend'
import type { createControlClient } from './client'
import { monitorLocalEnrollment } from './local-enroll-monitor'
import { reachAfterSignIn } from './local-enroll-reach'
import { log } from '../debug-log'
import { runOnHost } from '../ipc/ops-handlers'

export function bindLocalEnrollment(
  manager: ReturnType<typeof createHostManager>,
  control: ReturnType<typeof createControlClient>,
  localId: () => string | undefined,
) {
  const directory = (id: Parameters<typeof manager.directory>[0]) => {
    if (manager.directory(id)) broadcast('control:machinesChanged', undefined)
  }
  directory(getLocalEnrolledId())
  const enroll = monitorLocalEnrollment({
    user: remoteAccountUserId,
    local: () => {
      const id = localId()
      const connection = id ? manager.connection(id) : undefined
      return id && connection ? { hostId: id, connection } : undefined
    },
    control,
    directory,
    remember: setLocalEnrolledId,
    reach: () => {
      const run = async () => {
        const id = localId()
        if (!id || !manager.connection(id)) throw new Error('Not connected')
        return runOnHost(id, { op: 'machine.reach', args: {} })
      }
      const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms).unref())
      reachAfterSignIn(run, wait).then(
        (answer) =>
          log('enroll', 'machine.reach after sign-in', {
            status: answer?.status ?? 'unanswered',
            ...(answer?.status === 'denied' ? { code: answer.code } : {}),
          }),
        () => {},
      )
    },
    notice: (body) => {
      if (!piStubPath() && Notification.isSupported())
        new Notification({ title: 'Phosphor enrollment', body }).show()
    },
  })
  const offAccount = onRemoteAccountChange(enroll.changed)
  // The projection changes on lane traffic too. Coalesce those callbacks instead of
  // copying every lane on every frame; current() still checks the socket before approval.
  let timer: ReturnType<typeof setTimeout> | undefined
  return {
    changed() {
      timer ??= setTimeout(() => {
        timer = undefined
        enroll.changed()
      }, 250)
      timer.unref()
    },
    stop() {
      if (timer) clearTimeout(timer)
      enroll.stop()
      offAccount()
    },
  }
}
