import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeMachine, type FakeMachine } from '../__fixtures__/machine'
import { loadHostConfig } from '../config/load'
import type { ProbeResult } from '../machine/probe'
import { routeRepairAllowed } from '../machine/tailscale-repair'
import { createRunReadiness, runReach } from './run-readiness'

const name = 'bee.tail123.ts.net'
const status = JSON.stringify({
  BackendState: 'Running',
  Self: { DNSName: `${name}.` },
  CertDomains: [name],
})
const ours = JSON.stringify({
  TCP: { 47615: { HTTPS: true } },
  Web: { [`${name}:47615`]: { Handlers: { '/': { Proxy: 'http://127.0.0.1:47615' } } } },
})
const enableArgs = ['serve', '--bg', '--https=47615', 'http://127.0.0.1:47615']

let machine: FakeMachine
beforeEach(() => {
  machine = fakeMachine()
})
afterEach(() => machine.cleanup())

/** tailscaled with no route until the Host's exact `serve` runs. */
function tailscaled(serveCode = 0) {
  let route = '{}'
  const probe = vi.fn(async (_file: string, args: readonly string[]): Promise<ProbeResult> => {
    const change = args[0] === 'serve' && args[1] !== 'status'
    if (change && serveCode === 0) route = ours
    return {
      stdout: args[0] === 'status' ? status : change ? '' : route,
      stderr: '',
      code: change ? serveCode : 0,
      signal: null,
      timedOut: false,
      truncated: false,
    }
  })
  return {
    probe,
    changes: () =>
      probe.mock.calls.filter((call) => call[1][0] === 'serve' && call[1][1] !== 'status'),
  }
}

async function readinessFor(local: boolean, ports: ReturnType<typeof tailscaled>) {
  const loaded = await loadHostConfig(machine.configPath, process.getuid?.())
  if (!loaded.ok) throw new Error('config')
  const log = vi.fn()
  const run = createRunReadiness(
    {
      configPath: machine.configPath,
      uid: process.getuid?.(),
      env: machine.hostEnv,
      platform: 'darwin',
      now: () => 0,
      log,
      heartbeat: {
        readinessPorts: {
          probe: ports.probe,
          which: async (binary) => (binary === 'tailscale' ? '/fake/tailscale' : null),
          isNodeScript: async () => false,
          isFile: async () => false,
          resolve: async () => null,
        },
      },
    },
    { config: loaded.config, accounts: undefined, local },
  )
  return { run, log }
}

describe('createRunReadiness', () => {
  it('the local service adds its absent route back and reports the endpoint', async () => {
    const ports = tailscaled()
    const { run, log } = await readinessFor(true, ports)
    expect((await run.readiness()).tailscale).toBe('ok')
    expect(ports.changes().map((call) => call[1])).toEqual([enableArgs])
    expect(run.endpoint()).toBe(`https://${name}:47615`)
    expect(log).toHaveBeenCalledWith('host', 'tailscale.repair', {
      outcome: 'enabled',
      exitCode: 0,
    })
    await run.readiness()
    expect(ports.changes()).toHaveLength(1)
  })

  it('a headless Host never changes Tailscale', async () => {
    const ports = tailscaled()
    const { run } = await readinessFor(false, ports)
    await run.readiness()
    expect(ports.changes()).toEqual([])
    expect(run.endpoint()).toBeNull()
  })

  it('the local service respects a recorded disable', async () => {
    writeFileSync(join(dirname(machine.configPath), 'tailscale-off.json'), '{"version":1}', {
      mode: 0o600,
    })
    const ports = tailscaled()
    const { run } = await readinessFor(true, ports)
    await run.readiness()
    expect(ports.changes()).toEqual([])
  })

  it('a refused change keeps readiness and waits before trying again', async () => {
    const ports = tailscaled(1)
    const { run, log } = await readinessFor(true, ports)
    expect((await run.readiness()).tailscale).toBe('ok')
    await run.readiness()
    expect(ports.changes()).toHaveLength(1)
    expect(run.endpoint()).toBeNull()
    expect(log).toHaveBeenCalledWith('host', 'tailscale.repair', {
      outcome: 'failed',
      exitCode: 75,
    })
  })
})

describe('runReach', () => {
  const reachContext = (ports: ReturnType<typeof tailscaled>) => ({
    configPath: machine.configPath,
    uid: process.getuid?.(),
    env: machine.hostEnv,
    platform: 'darwin' as const,
    heartbeat: {
      readinessPorts: {
        probe: ports.probe,
        which: async (binary: string) => (binary === 'tailscale' ? '/fake/tailscale' : null),
        isNodeScript: async () => false,
        isFile: async () => false,
        resolve: async () => null,
      },
    },
  })

  it('enables the Host’s route, lifts a recorded disable and reports the endpoint', async () => {
    writeFileSync(join(dirname(machine.configPath), 'tailscale-off.json'), '{"version":1}', {
      mode: 0o600,
    })
    const ports = tailscaled()
    expect(await runReach(reachContext(ports))).toMatchObject({
      exitCode: 0,
      state: 'ours',
      endpoint: `https://${name}:47615`,
    })
    expect(ports.changes().map((call) => call[1])).toEqual([enableArgs])
    expect(routeRepairAllowed(machine.configPath, process.getuid?.())).toBe(true)
  })

  it('returns the enable’s refusal without an endpoint', async () => {
    const outcome = await runReach(reachContext(tailscaled(1)))
    expect(outcome).toMatchObject({ exitCode: 75, state: 'absent', endpoint: null })
    expect(outcome.message).toContain('could not be changed')
  })
})
