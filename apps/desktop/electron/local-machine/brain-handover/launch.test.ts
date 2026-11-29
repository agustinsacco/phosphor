import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  readLocalBrainSelection,
  selectLocalBrainOwner,
} from '@phosphor/session-runtime/brain/local-owner'
import type { LocalMachineStatus } from '@phosphor/shared/ipc'
import type * as OwnerGate from '../../brain/owner-gate'
import { writeBrainHandoverRecord } from '../../brain/owner-gate'
import { migrationPermit } from '../migration/journal'
import { settleBrainOwnerAtLaunch } from './launch'

const fake = vi.hoisted(() => ({
  userData: '',
  stateDir: '',
  finish: vi.fn(),
  launchGateStatus: vi.fn<() => LocalMachineStatus>(),
  open: vi.fn(async () => null),
}))
vi.mock('electron', () => ({ app: { getPath: () => fake.userData, getVersion: () => '0.0.0' } }))
vi.mock('../../brain/owner-gate', async (original) => ({
  ...(await original<typeof OwnerGate>()),
  finishBrainOwnerLaunch: fake.finish,
}))
vi.mock('../../brain/app-service', () => ({ desktopBrainApp: { brainChanged: vi.fn() } }))
vi.mock('../../debug-log', () => ({ log: vi.fn() }))
vi.mock('../launch-gate', () => ({ launchGateStatus: fake.launchGateStatus }))
vi.mock('../migration/desktop-ports', () => ({
  installedBrainStateDirectory: () => fake.stateDir,
  openServiceChannel: fake.open,
}))

let root: string
beforeEach(() => {
  vi.clearAllMocks()
  root = mkdtempSync(join(tmpdir(), 'harbor-brain-launch-'))
  fake.userData = join(root, 'desktop')
  fake.stateDir = join(root, 'state')
  mkdirSync(fake.userData, { mode: 0o700 })
  mkdirSync(fake.stateDir, { mode: 0o700 })
  fake.launchGateStatus.mockReturnValue({
    mode: 'in-app',
    migration: 'not-needed',
    readOnly: true,
    otherService: {},
  })
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const settle = () =>
  settleBrainOwnerAtLaunch('in-app', migrationPermit({ isPackaged: true, env: {} }))

it('does not open a second channel after the read-only consent probe cannot prove ownership', async () => {
  await settle()

  expect(fake.open).not.toHaveBeenCalled()
  expect(fake.finish).toHaveBeenCalledWith(fake.userData, 'moving', fake.stateDir)
  expect(readLocalBrainSelection(fake.stateDir)).toBe('unset')
})

it('uses an existing Desktop choice offline without probing the unproven service', async () => {
  expect(selectLocalBrainOwner(fake.stateDir, 'desktop')).toBe(true)
  await settle()

  expect(fake.open).not.toHaveBeenCalled()
  expect(fake.finish).toHaveBeenCalledWith(fake.userData, 'desktop', fake.stateDir)
})

it('leaves an interrupted move fenced if the consent probe cannot prove ownership', async () => {
  writeBrainHandoverRecord(fake.userData, {
    version: 1,
    migrationId: '10000000-0000-4000-8000-000000000001',
    phase: 'tombstoned',
  })
  await settle()

  expect(fake.open).not.toHaveBeenCalled()
  expect(fake.finish).toHaveBeenCalledWith(fake.userData, 'moving', fake.stateDir)
})

it('still probes when the consent probe proved the service holds the lock', async () => {
  fake.launchGateStatus.mockReturnValue({ mode: 'in-app', migration: 'not-needed', readOnly: true })
  await settle()

  expect(fake.open).toHaveBeenCalledOnce()
})
