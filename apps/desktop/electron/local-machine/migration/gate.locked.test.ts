import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeService } from './__fixtures__/fake-service'
import {
  ACCESS,
  UNREACHABLE,
  gateWorld as makeGateWorld,
  journalIn,
} from './__fixtures__/gate-world'
import { JOURNAL_FILE, MIGRATION_DIR } from './journal'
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

const lockHolder = async () => ({ pid: 4242, program: 'phosphor run' })

const gateWorld = (over: Partial<GatePorts> = {}) =>
  makeGateWorld(root, { locked: true, waitingLanes: () => 7, ownershipRetryMs: 1, ...over })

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

  it('a refusal the user must fix stays in-app, naming what to change; it never locks', async () => {
    const w = gateWorld()
    const scan = w.runner.ports.scan
    const spellings: GatePorts['runner']['scan'] = async (input) => ({
      ...(await scan(input)),
      duplicateFolders: ['/fixture/link-to-app'],
    })
    const gate = createLaunchGate({ ...w.ports, runner: { ...w.runner.ports, scan: spellings } })
    expect(await gate.run()).toBe('in-app')
    expect(gate.status()).toEqual({
      mode: 'in-app',
      migration: 'failed',
      failure: { step: 'plan', code: 'folder-spellings' },
      refusal: { code: 'folder-spellings', items: ['/fixture/link-to-app'] },
    })
  })

  it('an incomplete inventory stays in-app with the count and what could not be read', async () => {
    const w = gateWorld()
    const scan = w.runner.ports.scan
    const incomplete: GatePorts['runner']['scan'] = async (input) => ({
      ...(await scan(input)),
      incomplete: { worktrees: 1 },
      unread: ['/fixture/src/app'],
    })
    const gate = createLaunchGate({ ...w.ports, runner: { ...w.runner.ports, scan: incomplete } })
    expect(await gate.run()).toBe('in-app')
    expect(gate.status()).toMatchObject({
      failure: { step: 'plan', code: 'incomplete-worktrees' },
      refusal: { code: 'incomplete-worktrees', count: 1, items: ['/fixture/src/app'] },
    })
  })

  it('a move that runs out of budget stays in-app and retries next launch', async () => {
    const w = gateWorld()
    const slow: GatePorts['runner'] = {
      ...w.runner.ports,
      budgetMs: 1,
      scan: (input) =>
        new Promise((r) => setTimeout(() => void w.runner.ports.scan(input).then(r), 50)),
    }
    const gate = createLaunchGate({ ...w.ports, runner: slow })
    expect(await gate.run()).toBe('in-app')
    expect(gate.status()).toMatchObject({ refusal: { code: 'budget' } })
  })

  it('Desktop’s own service owns lanes: consent stays in-app, read-only, never locked', async () => {
    const owning = fakeService({ standby: false })
    const w = gateWorld({
      readLock: async () => 'daemon',
      openChannel: async () => owning.channel,
      lockHolder,
    })
    const gate = createLaunchGate(w.ports)
    expect(await gate.run()).toBe('in-app')
    expect(gate.status()).toEqual({
      mode: 'in-app',
      migration: 'consent-needed',
      notice: 'other-daemon',
      readOnly: true,
    })
    expect(w.decide).toHaveBeenCalledWith('in-app', expect.anything(), { readOnly: true })
  })

  it('an unforeseen failure while deciding runs in-app, as before', async () => {
    const w = gateWorld({ readLock: () => Promise.reject(new Error('EIO')) })
    const gate = createLaunchGate(w.ports)
    expect(await gate.run()).toBe('in-app')
    expect(gate.status()).toMatchObject({ mode: 'in-app', migration: 'not-needed' })
    expect(gate.status().blocked).toBeUndefined()
  })

  it('an unreadable journal with no service evidence stays in-app and failed', async () => {
    const w = gateWorld({ recordedFeatures: () => null })
    mkdirSync(join(root, MIGRATION_DIR), { recursive: true })
    writeFileSync(join(root, MIGRATION_DIR, JOURNAL_FILE), '{not json')
    const gate = createLaunchGate(w.ports)
    expect(await gate.run()).toBe('in-app')
    expect(gate.status()).toEqual({
      mode: 'in-app',
      migration: 'failed',
      failure: { step: 'preflight', code: 'journal-unreadable' },
    })
  })

  it('a running service with nothing to move: adopted when the owner key opens it', async () => {
    const w = gateWorld({
      readLock: async () => 'daemon',
      legacyKeys: () => false,
      recordedFeatures: () => null,
    })
    const gate = createLaunchGate(w.ports)
    expect(await gate.run()).toBe('daemon')
    expect(w.decide).toHaveBeenCalledWith('daemon', ACCESS)
    expect(gate.status()).toEqual({ mode: 'daemon', migration: 'not-needed' })
    expect(w.service.calls).not.toContain('owner.migrate.begin')
  })

  it('a running service the owner key cannot open: in-app with its notice, never locked', async () => {
    const w = gateWorld({
      readLock: async () => 'daemon',
      legacyKeys: () => false,
      recordedFeatures: () => null,
      openChannel: async () => null,
    })
    const gate = createLaunchGate(w.ports)
    expect(await gate.run()).toBe('in-app')
    expect(gate.status()).toEqual({
      mode: 'in-app',
      migration: 'not-needed',
      notice: 'other-daemon',
    })
  })

  it('over the limits is known from the scan alone, with no service reachable', async () => {
    const inventory = async () => ({ folders: 3, lanes: 1200 })
    const cases: Partial<GatePorts>[] = [
      { openChannel: async () => null },
      { access: null },
      { recordedFeatures: () => null },
    ]
    for (const over of cases) {
      const w = gateWorld({ ...over, inventory })
      const gate = createLaunchGate(w.ports)
      expect(await gate.run()).toBe('in-app')
      expect(gate.status()).toMatchObject({
        mode: 'in-app',
        notice: 'limits',
        limits: { folders: 3, lanes: 1200, maxFolders: 64, maxLanes: 1000 },
      })
    }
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

  it('Retry while locked: relaunches once a standby service answers, offline; otherwise reruns setup', async () => {
    const w = gateWorld()
    let answering = false
    const gate = createLaunchGate({
      ...w.ports,
      openChannel: async () => (answering ? w.service.channel : null),
    })
    expect(await gate.run()).toBe('daemon')
    expect(gate.status().blocked?.reason).toBe('setup')
    expect(await gate.lockedRetry()).toBe('setup')
    answering = true
    expect(await gate.lockedRetry()).toBe('relaunch')
    const owning = fakeService({ standby: false })
    const busy = createLaunchGate({ ...w.ports, openChannel: async () => owning.channel })
    await busy.run()
    expect(await busy.lockedRetry()).toBe('setup')
  })

  it('an unchanged refused inventory is not scanned again until it changes or the user retries', async () => {
    const w = gateWorld()
    const scan = vi.fn(async (input: Parameters<GatePorts['runner']['scan']>[0]) => ({
      ...(await w.runner.ports.scan(input)),
      duplicateFolders: ['/fixture/link-to-app'],
    }))
    let fingerprint = 'f1'
    const ports = {
      ...w.ports,
      fingerprint: () => fingerprint,
      runner: { ...w.runner.ports, scan },
    }
    const first = createLaunchGate(ports)
    expect(await first.run()).toBe('in-app')
    expect(scan).toHaveBeenCalledTimes(1)
    const again = createLaunchGate(ports)
    expect(await again.run()).toBe('in-app')
    expect(scan).toHaveBeenCalledTimes(1)
    expect(again.status()).toEqual(first.status())
    expect(w.service.calls.filter((c) => c === 'owner.migrate.begin')).toHaveLength(0)
    fingerprint = 'f2'
    await createLaunchGate(ports).run()
    expect(scan).toHaveBeenCalledTimes(2)
    await createLaunchGate(ports).retry()
    await createLaunchGate(ports).run()
    expect(scan).toHaveBeenCalledTimes(3)
  })

  it('consent the owner key cannot give: in-app read-only, naming the lock holder, never locked', async () => {
    const w = gateWorld({
      readLock: async () => 'daemon',
      openChannel: async () => null,
      lockHolder,
    })
    const gate = createLaunchGate(w.ports)
    expect(await gate.run()).toBe('in-app')
    expect(gate.status()).toEqual({
      mode: 'in-app',
      migration: 'consent-needed',
      notice: 'other-daemon',
      readOnly: true,
      otherService: { pid: 4242, role: 'phosphor run' },
    })
    expect(w.decide).toHaveBeenCalledWith('in-app', expect.anything(), { readOnly: true })
  })

  it('Retry with an authenticated standby service but no install record: records it, then relaunches', async () => {
    const recordService = vi.fn()
    const w = gateWorld({ recordedFeatures: () => null, recordService })
    expect(await createLaunchGate(w.ports).lockedRetry()).toBe('relaunch')
    expect(recordService).toHaveBeenCalledWith(
      expect.objectContaining({ machineId: w.service.channel.machineId }),
    )
    const unwritable = createLaunchGate({
      ...w.ports,
      recordService: () => {
        throw new Error('EACCES')
      },
    })
    expect(await unwritable.lockedRetry()).toBe('setup')
  })

  it('a transient plan failure is not remembered; a remembered refusal expires after a day', async () => {
    const w = gateWorld()
    const scan = vi.fn(async (input: Parameters<GatePorts['runner']['scan']>[0]) => ({
      ...(await w.runner.ports.scan(input)),
      duplicateFolders: ['/fixture/link-to-app'],
    }))
    let now = Date.parse('2026-11-28T00:00:00Z')
    const flaky = {
      ...w.service.channel,
      call: ((method, params) =>
        method === 'owner.index'
          ? Promise.reject(new Error('timeout'))
          : w.service.channel.call(method, params)) as typeof w.service.channel.call,
    }
    const runner = { ...w.runner.ports, scan, now: () => now }
    const transient = {
      ...w.ports,
      fingerprint: () => 'f1',
      runner,
      openChannel: async () => flaky,
    }
    expect(await createLaunchGate(transient).run()).toBe('in-app')
    expect(await createLaunchGate(transient).run()).toBe('in-app')
    expect(scan).toHaveBeenCalledTimes(2)
    const ports = { ...w.ports, fingerprint: () => 'f1', runner }
    await createLaunchGate(ports).run()
    await createLaunchGate(ports).run()
    expect(scan).toHaveBeenCalledTimes(3)
    now += 24 * 60 * 60 * 1000 + 1
    await createLaunchGate(ports).run()
    expect(scan).toHaveBeenCalledTimes(4)
  })

  it('an inventory that runs out of the move’s budget stays in-app with the budget notice', async () => {
    const w = gateWorld()
    const gate = createLaunchGate({
      ...w.ports,
      openChannel: async () => null,
      inventory: () => new Promise(() => {}),
      runner: { ...w.runner.ports, budgetMs: 20 },
    })
    expect(await gate.run()).toBe('in-app')
    expect(gate.status()).toMatchObject({
      mode: 'in-app',
      migration: 'failed',
      refusal: { code: 'budget' },
    })
    expect(gate.status().blocked).toBeUndefined()
  })

  it('Desktop’s service in standby while something else holds the lock: read-only, naming the holder', async () => {
    const w = gateWorld({ readLock: async () => 'daemon', lockHolder })
    const gate = createLaunchGate(w.ports)
    expect(await gate.run()).toBe('in-app')
    expect(gate.status()).toEqual({
      mode: 'in-app',
      migration: 'consent-needed',
      notice: 'other-daemon',
      readOnly: true,
      otherService: { pid: 4242, role: 'phosphor run' },
    })
    expect(w.decide).toHaveBeenCalledWith('in-app', expect.anything(), { readOnly: true })
  })

  it('an inventory that finishes after the budget publishes nothing', async () => {
    const w = gateWorld()
    let finish: (counts: { folders: number; lanes: number }) => void = () => {}
    const gate = createLaunchGate({
      ...w.ports,
      openChannel: async () => null,
      inventory: () => new Promise((resolve) => (finish = resolve)),
      runner: { ...w.runner.ports, budgetMs: 10 },
    })
    expect(await gate.run()).toBe('in-app')
    const before = gate.status()
    finish({ folders: 1, lanes: 5000 })
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(gate.status()).toBe(before)
    expect(gate.status()).toMatchObject({ refusal: { code: 'budget' } })
  })

  it('a break-glass revert keeps the in-app runtime for this release', async () => {
    const w = gateWorld()
    w.seed(journalIn('reverted'))
    expect(await createLaunchGate(w.ports).run()).toBe('in-app')
  })
})
