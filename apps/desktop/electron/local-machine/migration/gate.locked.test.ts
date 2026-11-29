import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fakeService } from './__fixtures__/fake-service'
import { UNREACHABLE, gateWorld as makeGateWorld, journalIn } from './__fixtures__/gate-world'
import { createLaunchGate, type GatePorts } from './gate'

/**
 * The locked policy (packaged builds): no launch outcome starts the in-app
 * runtime. Where today's gate would choose in-app, This Mac is locked in
 * daemon mode over an address that never answers, with the reason, until a
 * later launch moves it to the service. Only a break-glass revert stays in-app.
 */

let root: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'm3-locked-'))
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const gateWorld = (over: Partial<GatePorts> = {}) =>
  makeGateWorld(root, { locked: true, waitingLanes: () => 7, ...over })

async function lockedRun(over: Partial<GatePorts> = {}) {
  const w = gateWorld(over)
  const gate = createLaunchGate(w.ports)
  expect(await gate.run()).toBe('daemon')
  expect(w.decide).toHaveBeenCalledTimes(1)
  expect(w.decide).toHaveBeenCalledWith('daemon', UNREACHABLE)
  return { w, status: gate.status() }
}

describe('launch gate, locked policy', () => {
  it('no service set up yet: locked for setup, saying how many lanes wait to move', async () => {
    const { status } = await lockedRun({ recordedFeatures: () => null })
    expect(status).toEqual({
      mode: 'daemon',
      migration: 'not-needed',
      service: 'down',
      blocked: { reason: 'setup', waitingLanes: 7 },
    })
  })

  it('no service location for this computer: locked as unsupported', async () => {
    const { status } = await lockedRun({ access: null })
    expect(status.blocked).toEqual({ reason: 'unsupported', waitingLanes: 7 })
  })

  it('a service that is not in standby yet: locked while it gets ready', async () => {
    const owning = fakeService({ standby: false })
    const { status } = await lockedRun({ openChannel: async () => owning.channel })
    expect(status).toMatchObject({ migration: 'waiting', blocked: { reason: 'setup' } })
  })

  it('a failed move: locked with its failure, and the next launch tries again', async () => {
    const w = gateWorld()
    const scan = w.runner.ports.scan
    const incomplete: GatePorts['runner']['scan'] = async (input) => ({
      ...(await scan(input)),
      incomplete: { archives: 1000 },
    })
    const { status } = await lockedRun({ runner: { ...w.runner.ports, scan: incomplete } })
    expect(status).toMatchObject({
      mode: 'daemon',
      migration: 'failed',
      failure: { step: 'plan', code: 'incomplete-archives' },
      blocked: { reason: 'failed' },
    })
  })

  it('another service owns lanes: locked until the user answers the consent', async () => {
    const { status } = await lockedRun({ readLock: async () => 'daemon' })
    expect(status).toMatchObject({
      migration: 'consent-needed',
      notice: 'other-daemon',
      blocked: { reason: 'consent' },
    })
  })

  it('an unforeseen failure while deciding locks, never in-app', async () => {
    const { status } = await lockedRun({ readLock: () => Promise.reject(new Error('EIO')) })
    expect(status).toMatchObject({ mode: 'daemon', blocked: { reason: 'failed' } })
  })

  it('over the limits: stays in-app with the counts, and moves on the launch after it gets under', async () => {
    const w = gateWorld()
    const scan = w.runner.ports.scan
    const folders = Array.from({ length: 65 }, (_, i) => ({
      path: `/r/${i}`,
      name: `r${i}`,
      sandbox: false,
    }))
    const over: GatePorts['runner']['scan'] = async (input) => ({ ...(await scan(input)), folders })
    const gate = createLaunchGate({ ...w.ports, runner: { ...w.runner.ports, scan: over } })
    expect(await gate.run()).toBe('in-app')
    expect(w.decide).toHaveBeenCalledWith('in-app', expect.anything())
    expect(gate.status()).toEqual({
      mode: 'in-app',
      migration: 'failed',
      failure: { step: 'plan', code: 'limits' },
      notice: 'limits',
      limits: { folders: 65, lanes: 0, maxFolders: 64, maxLanes: 1000 },
    })
    const under = createLaunchGate(w.ports)
    expect(await under.run()).toBe('daemon')
    expect(under.status()).toEqual({ mode: 'daemon', migration: 'committed' })
  })

  it('a break-glass revert keeps the in-app runtime for this release', async () => {
    const w = gateWorld()
    w.seed(journalIn('reverted'))
    expect(await createLaunchGate(w.ports).run()).toBe('in-app')
  })
})
