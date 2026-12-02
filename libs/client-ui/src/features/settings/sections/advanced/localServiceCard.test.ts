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

it('a failed install: the headline once, then the cause in plain words, the raw text under Details', () => {
  on('linux')
  const detail = 'pi: pi --version failed: env: node: No such file'
  const view = migrationView({ ...inApp, install: { state: 'failed', detail } })!
  expect(view.headline).toBe('Couldn’t set up the Phosphor service')
  expect(view.why[0]).not.toContain('Couldn’t set up')
  expect(view.why[0]).toMatch(/^pi can’t find Node.js/)
  expect(view.fix).toContain('Then restart Phosphor.')
  expect(view.buttons).toEqual([{ kind: 'restart' }])
  expect(view.details).toBe(detail)
  const unknown = migrationView({ ...inApp, install: { state: 'failed', detail: 'disk full' } })!
  expect(unknown.why[0]).toBe('The installer reported: disk full.')
  expect(unknown.fix).toContain('Phosphor tries again later')
  expect(unknown.details).toBeUndefined()
})

it('a locked setup that failed on a known cause says that cause, and still offers Retry', () => {
  on('linux')
  const view = migrationView({
    ...STATES.locked!,
    install: { state: 'failed', detail: 'systemctl --user: no user session' },
  })!
  expect(view.why.join(' ')).toContain('user session')
  expect(view.fix).toContain('loginctl enable-linger $USER')
  expect(view.buttons).toEqual([{ kind: 'action', action: 'retry-migration', label: 'Retry' }])
})

it('an installed service older than the newest release says it updates under Software once lanes move', () => {
  on('linux')
  const view = migrationView({
    ...inApp,
    install: { state: 'installed', version: '0.2.116', latest: '0.2.120' },
  })!
  expect(view.why.join(' ')).toContain(
    '0.2.120 is newer. Once lanes move, update it under Advanced → Software.',
  )
})

it('after Retry (waiting), the fix is a restart and the card keeps Restart Phosphor', () => {
  on('linux')
  const view = migrationView({ ...inApp, migration: 'waiting' })!
  expect(view.why.join(' ')).toContain('the next time Phosphor starts')
  expect(view.buttons).toEqual([{ kind: 'restart' }])
})

it('a service that must update first says how, and promises no retry that never comes', () => {
  on('linux')
  const view = migrationView({
    ...inApp,
    install: {
      state: 'blocked',
      detail: 'Phosphor service 1.0.0 must update to 1.2.3 first.',
      version: '1.0.0',
      latest: '1.2.3',
    },
  })!
  expect(view.fix).toContain('phosphor update')
  expect(view.fix).not.toContain('tries again later')
  expect(view.buttons).toEqual([{ kind: 'restart' }])
})

it('locked, a service that must update first never says lanes run in Desktop, and offers Restart beside Retry', () => {
  on('linux')
  const view = migrationView({
    ...STATES.locked!,
    install: {
      state: 'blocked',
      detail: 'Phosphor service 1.0.0 must update to 1.2.3 first.',
      version: '1.0.0',
      latest: '1.2.3',
    },
  })!
  expect(view.why.join(' ')).not.toContain('keeps running its lanes in Desktop')
  expect(view.fix).toContain('phosphor update')
  expect(view.buttons).toEqual([
    { kind: 'restart' },
    { kind: 'action', action: 'retry-migration', label: 'Retry' },
  ])
})
