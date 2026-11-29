import { join } from 'node:path'
import { vi } from 'vitest'
import { LOCAL_SERVICE_FEATURES } from '@phosphor/session-runtime/host-install/release-source'
import type { LocalDaemonAccess } from '../../mode'
import type { GatePorts } from '../gate'
import {
  MIGRATION_DIR,
  journalWriter,
  newJournal,
  readJournal,
  withState,
  type MigrationJournal,
} from '../journal'
import { fakeService } from './fake-service'
import { runnerPorts } from './runner-ports'

/** The launch gate over a scratch userData, an in-memory service and recorded features. */

export const PERMIT = { allowed: true, brand: 'migration-permit' } as const
export const ACCESS: LocalDaemonAccess = {
  location: { kind: 'dev', socket: '/nonexistent/s.sock', configDir: '/nonexistent/c' },
  ownerKey: () => Promise.reject(new Error('no key in tests')),
}
export const UNREACHABLE: LocalDaemonAccess = { ...ACCESS, location: { ...ACCESS.location } }

export function gateWorld(root: string, over: Partial<GatePorts> = {}) {
  const service = fakeService()
  const runner = runnerPorts(root)
  const decide = vi.fn()
  const openChannel = vi.fn(async () => service.channel)
  const ports: GatePorts = {
    migrationDir: join(root, MIGRATION_DIR),
    permit: PERMIT,
    packaged: true,
    locked: false,
    readLock: async () => 'free',
    legacyKeys: () => true,
    localRuntime: () => false,
    recordedFeatures: () => [...LOCAL_SERVICE_FEATURES],
    access: ACCESS,
    unreachable: UNREACHABLE,
    e2eDaemon: false,
    openChannel,
    runner: runner.ports,
    decide,
    ...over,
  }
  const journal = () => {
    const read = readJournal(ports.migrationDir)
    return read.kind === 'ok' ? read.journal : null
  }
  const seed = (j: MigrationJournal) => journalWriter(ports.migrationDir, PERMIT).write(j)
  return { service, runner, decide, openChannel, ports, journal, seed }
}

export const AT = '2026-11-23T09:00:00.000Z'
export const PREVIOUS = '00000000-0000-4000-8000-0000000000ff'
export const journalIn = (state: MigrationJournal['state']) =>
  withState(newJournal({ migrationId: PREVIOUS, desktopVersion: '2.0.0', at: AT }), state, AT)
