import { afterEach, expect, it, vi } from 'vitest'
import type { LocalMachineStatus } from '@phosphor/shared/ipc'
import { migrationView, readyView, recoveryView } from './localServiceCard'

afterEach(() => vi.unstubAllGlobals())
const on = (platform: string) => vi.stubGlobal('window', { phosphor: { platform } })
const inApp: LocalMachineStatus = { mode: 'in-app', migration: 'not-needed' }
const text = (status: LocalMachineStatus) => {
  const view = migrationView(status)!
  return [view.headline, ...view.why, view.fix ?? ''].join(' ')
}

/** Every state the card can show, each with a cause, a fix and a button where there is one. */
const STATES: Record<string, LocalMachineStatus> = {
  installed: { ...inApp, install: { state: 'installed', version: '0.2.116' } },
  'install failed': { ...inApp, install: { state: 'failed', detail: 'no user session' } },
  locked: {
    mode: 'daemon',
    migration: 'not-needed',
    service: 'down',
    blocked: { reason: 'setup', waitingLanes: 12 },
  },
  unsupported: { mode: 'daemon', migration: 'not-needed', blocked: { reason: 'unsupported' } },
  'other service': {
    ...inApp,
    migration: 'consent-needed',
    readOnly: true,
    otherService: { pid: 4242 },
  },
  consent: { ...inApp, migration: 'consent-needed' },
  failed: { ...inApp, migration: 'failed', failure: { step: 'backup', code: 'eio' } },
  refused: { ...inApp, migration: 'failed', refusal: { code: 'routine-folder', items: ['/x'] } },
  reverted: { ...inApp, migration: 'reverted' },
  'state folder': { ...inApp, notice: 'state-folder' },
  'other daemon': { ...inApp, notice: 'other-daemon' },
  'dev build': { ...inApp, notice: 'dev-build' },
}

it('gives every failure, refusal and install state a headline, a cause and a fix', () => {
  on('linux')
  for (const [name, status] of Object.entries(STATES)) {
    const view = migrationView(status)
    expect(view?.headline, name).toBeTruthy()
    expect(view?.why.length, name).toBeGreaterThan(0)
    expect(view?.fix, name).toBeTruthy()
    expect(text(status), name).not.toMatch(/\bMac\b/)
  }
})

it('says where lanes run, and offers Restart Phosphor where the fix is a restart', () => {
  on('linux')
  expect(migrationView(inApp)).toMatchObject({
    headline: 'Lanes run in Desktop for now',
    why: ['This computer keeps running its lanes in Desktop.'],
  })
  expect(migrationView(STATES.installed!)).toMatchObject({
    why: [
      'Phosphor service 0.2.116 is installed. This computer moves its lanes to it the next time Phosphor starts.',
    ],
    buttons: [{ kind: 'restart' }],
  })
  expect(migrationView(STATES.locked!)).toMatchObject({
    headline: 'Waiting for setup',
    buttons: [{ kind: 'action', action: 'retry-migration' }],
  })
  expect(migrationView(STATES['other service']!)?.buttons).toEqual([
    { kind: 'restart' },
    { kind: 'action', action: 'export-diagnostics', label: 'Export diagnostics' },
  ])
  expect(readyView().headline).toBe('Lanes run on the Phosphor service')
  expect(recoveryView({ mode: 'daemon', migration: 'committed', service: 'down' }).buttons).toEqual(
    [{ kind: 'action', action: 'start-service', label: 'Start service' }, { kind: 'reconnect' }],
  )
})

it('names this Mac on macOS', () => {
  on('darwin')
  expect(text(STATES.installed!)).toContain('This Mac moves its lanes to it')
  expect(text(inApp)).toContain('This Mac keeps running its lanes in Desktop.')
  expect(readyView().why[0]).toContain('runs this Mac’s lanes')
})
