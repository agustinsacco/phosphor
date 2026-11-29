import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeMachine, type FakeMachine } from '../__fixtures__/machine'
import type { ProbeResult } from '../machine/probe'
import { runReach } from './tailscale-publish'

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

  it('enables the Host’s route and reports the endpoint', async () => {
    const ports = tailscaled()
    expect(await runReach(reachContext(ports))).toMatchObject({
      exitCode: 0,
      state: 'ours',
      endpoint: `https://${name}:47615`,
    })
    expect(ports.changes().map((call) => call[1])).toEqual([enableArgs])
  })

  it('returns the enable’s refusal without an endpoint', async () => {
    const outcome = await runReach(reachContext(tailscaled(1)))
    expect(outcome).toMatchObject({ exitCode: 75, state: 'absent', endpoint: null })
    expect(outcome.message).toContain('could not be changed')
  })
})
