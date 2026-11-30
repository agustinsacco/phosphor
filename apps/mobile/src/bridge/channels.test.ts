import { describe, expect, expectTypeOf, it } from 'vitest'
import type { IpcInvokeChannel, PhosphorApi } from '@phosphor/shared/ipc'
import { IPC_WEB } from '@phosphor/shared/ipc-web'
import {
  EXPO_CHANNELS,
  NO_CONFIGURE,
  NO_FILE_WRITES,
  NO_LIVE_HTML,
  NO_TERMINAL,
  UNKNOWN_CHANNEL,
  expoAdmission,
} from './channels'
import { type EXPO_SUBSCRIPTIONS, forwardedTopic, type PhosphorSubscription } from './topics'

const EXPO_REFUSALS = [NO_TERMINAL, NO_FILE_WRITES, NO_CONFIGURE, NO_LIVE_HTML]

describe('EXPO_CHANNELS (contract §1)', () => {
  it('has exactly one row for every IPC channel', () => {
    expectTypeOf(EXPO_CHANNELS).toEqualTypeOf<
      Readonly<Record<IpcInvokeChannel, (typeof EXPO_CHANNELS)[IpcInvokeChannel]>>
    >()
    expect(Object.keys(EXPO_CHANNELS).sort()).toEqual(Object.keys(IPC_WEB).sort())
  })

  it('decides every channel the PWA supports explicitly; the rest keep the PWA refusal', () => {
    for (const [channel, web] of Object.entries(IPC_WEB)) {
      const row = EXPO_CHANNELS[channel as IpcInvokeChannel]
      if (web.kind === 'unsupported' && channel !== 'account:cancelSignIn')
        expect([channel, row]).toEqual([channel, { kind: 'refuse', reason: web.reason }])
      else if (row.kind === 'refuse') expect(EXPO_REFUSALS).toContain(row.reason)
    }
    expect(EXPO_CHANNELS['account:cancelSignIn'].kind).toBe('broker')
  })

  it('refuses terminal, file writes, configure and Brain (decisions Q1/Q5) and inert HTML (Q8)', () => {
    const reason = (c: IpcInvokeChannel) => {
      const row = EXPO_CHANNELS[c]
      return row.kind === 'refuse' ? row.reason : row.kind
    }
    for (const c of [
      'pty:create',
      'pty:write',
      'hosts:machineShell',
      'hosts:providerLogin',
    ] as const)
      expect(reason(c)).toBe(NO_TERMINAL)
    for (const c of ['fs:writeFile', 'fs:rename', 'fs:trash', 'fs:transfer'] as const)
      expect(reason(c)).toBe(NO_FILE_WRITES)
    for (const c of ['hosts:settingsPatch', 'hosts:claudeAccount', 'hosts:skillInstall'] as const)
      expect(reason(c)).toBe(NO_CONFIGURE)
    expect(reason('artifacts:stageHtml')).toBe(NO_LIVE_HTML)
    for (const c of Object.keys(IPC_WEB).filter((c) => /brain/i.test(c)))
      expect(EXPO_CHANNELS[c as IpcInvokeChannel].kind).toBe('refuse')
  })

  it('admits machine management through Control (decisions Q6)', () => {
    for (const c of [
      'control:machines',
      'control:lookupEnrollment',
      'control:approveEnrollment',
      'control:renameMachine',
      'control:removeMachine',
      'control:setMachineReach',
    ] as const)
      expect(EXPO_CHANNELS[c].kind).toBe('admit')
    const rename = EXPO_CHANNELS['control:renameMachine']
    expect(rename.kind === 'admit' && rename.decode(['id', 'Desk'])).toBe(true)
    expect(rename.kind === 'admit' && rename.decode(['id'])).toBe(false)
  })

  it('refuses names that are not channels, including prototype keys', () => {
    for (const name of ['made:up', '__proto__', 'constructor', 'toString'])
      expect(expoAdmission(name)).toEqual({ kind: 'refuse', reason: UNKNOWN_CHANNEL })
  })

  it('pi:command admits the remote lane allowlist only, never bash', () => {
    const row = EXPO_CHANNELS['pi:command']
    if (row.kind !== 'admit') throw new Error('pi:command must be admitted')
    expect(row.decode(['h', { type: 'prompt', message: 'hi' }])).toBe(true)
    expect(row.decode(['h', { type: 'abort_bash' }])).toBe(true)
    expect(row.decode(['h', { type: 'bash', command: 'ls' }])).toBe(false)
    expect(row.decode(['h', { type: 'export_html' }])).toBe(false)
  })
})

describe('EXPO_SUBSCRIPTIONS (contract §1.5)', () => {
  it('has a row for every window.phosphor subscription', () => {
    expectTypeOf<keyof typeof EXPO_SUBSCRIPTIONS>().toEqualTypeOf<PhosphorSubscription>()
    expectTypeOf<PhosphorSubscription>().toEqualTypeOf<Extract<keyof PhosphorApi, `on${string}`>>()
  })

  it('forwards the admitted topics and lane streams only', () => {
    for (const topic of ['account', 'machines', 'hosts', 'openLane', 'pi:event:h1'])
      expect(forwardedTopic(topic)).toBe(true)
    for (const topic of ['pty-data:1', 'files', 'pi:event:', 'local-machine', 'updates'])
      expect(forwardedTopic(topic)).toBe(false)
  })
})
