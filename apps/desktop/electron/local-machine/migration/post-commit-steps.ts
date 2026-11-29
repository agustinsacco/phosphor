import { mergeRecovered, type RecoveredDraft } from '../../app/recovered-drafts'
import { readMigrationBackup, liveConfig, writeConfig } from '../../prefs/migration-config'
import type { PostCommitInput, PostCommitSteps } from './post-commit'
import { parkRoutines, quarantineConfig, type RoutinesFile } from './quarantine'
import { rekeyDevice } from './rekey'

function saved(input: PostCommitInput, routinesFile: RoutinesFile) {
  const { plan, journal } = input
  if (
    journal.state !== 'committed' ||
    !journal.machineId ||
    plan.machineId !== journal.machineId ||
    plan.migrationId !== journal.migrationId
  )
    throw new Error('The plan does not identify this committed migration.')
  return {
    ...readMigrationBackup(input.backupDir, journal.migrationId, routinesFile),
    host: journal.machineId,
  }
}
export function createPostCommitSteps(ports: { routinesFile: RoutinesFile }): PostCommitSteps {
  return {
    device: async (input) => {
      const { config, host } = saved(input, ports.routinesFile)
      const { fields, orphans } = rekeyDevice(config, input.plan, host)
      const live = liveConfig(input.userData)
      writeConfig(input.userData, {
        ...live,
        ...fields,
        recoveredDrafts: mergeRecovered(
          live.recoveredDrafts as RecoveredDraft[] | undefined,
          fields.recoveredDrafts as RecoveredDraft[],
        ),
      })
      input.log('device-rekey', { orphans })
    },
    quarantine: async (input) => {
      saved(input, ports.routinesFile)
      const next = quarantineConfig(liveConfig(input.userData))
      parkRoutines(input.userData, ports.routinesFile, input.journal.migrationId)
      writeConfig(input.userData, next)
    },
  }
}
