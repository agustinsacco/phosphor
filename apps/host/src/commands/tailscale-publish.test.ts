import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeMachine, type FakeMachine } from '../__fixtures__/machine'
import type { ProbeResult } from '../machine/probe'
import { createEnrollPublish, publishRoute } from './tailscale-publish'

const name = 'bee.tail123.ts.net'
/** The running listener's port, which differs from `api.port` on disk (47615). */
const bound = 47616
const status = JSON.stringify({
  BackendState: 'Running',
  Self: { DNSName: `${name}.` },
  CertDomains: [name],
})
const ours = JSON.stringify({
  TCP: { [bound]: { HTTPS: true } },
  Web: { [`${name}:${bound}`]: { Handlers: { '/': { Proxy: `http://127.0.0.1:${bound}` } } } },
})
const enableArgs = ['serve', '--bg', `--https=${bound}`, `http://127.0.0.1:${bound}`]

let machine: FakeMachine
beforeEach(() => {
  machine = fakeMachine()
})
afterEach(() => machine.cleanup())

/** tailscaled with no route until the Host's exact `serve` runs; `operator` is its OperatorUser. */
function tailscaled(serveCode = 0, operator = 'ada') {
  let route = '{}'
  const probe = vi.fn(async (_file: string, args: readonly string[]): Promise<ProbeResult> => {
    const change = args[0] === 'serve' && args[1] !== 'status'
    if (change && serveCode === 0) route = ours
    const stdout =
      args[0] === 'status'
        ? status
        : args[0] === 'debug'
          ? JSON.stringify({ OperatorUser: operator })
          : change
            ? ''
            : route
    return {
      stdout,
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

const publishContext = (
  ports: ReturnType<typeof tailscaled>,
  platform: NodeJS.Platform = 'darwin',
) => ({
  configPath: machine.configPath,
  uid: process.getuid?.(),
  env: machine.hostEnv,
  platform,
  user: 'ada',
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

describe('publishRoute', () => {
  it('publishes the running listener’s port and reports its endpoint', async () => {
    const ports = tailscaled()
    expect(await publishRoute(publishContext(ports), bound)).toMatchObject({
      exitCode: 0,
      state: 'ours',
      endpoint: `https://${name}:${bound}`,
    })
    expect(ports.changes().map((call) => call[1])).toEqual([enableArgs])
  })

  it('returns the enable’s refusal without an endpoint', async () => {
    const outcome = await publishRoute(publishContext(tailscaled(1)), bound)
    expect(outcome).toMatchObject({ exitCode: 75, state: 'absent', endpoint: null })
    expect(outcome.message).toContain('could not be changed')
  })

  it('on Linux refuses with setup’s operator fix before any write', async () => {
    const ports = tailscaled(0, 'root')
    const outcome = await publishRoute(publishContext(ports, 'linux'), bound)
    expect(outcome).toMatchObject({
      exitCode: 75,
      message: 'Run: sudo tailscale set --operator=ada',
      endpoint: null,
    })
    expect(ports.changes()).toEqual([])
  })

  it('on Linux publishes once this user is Tailscale’s operator', async () => {
    const ports = tailscaled(0, 'ada')
    expect((await publishRoute(publishContext(ports, 'linux'), bound)).exitCode).toBe(0)
    expect(ports.changes().map((call) => call[1])).toEqual([enableArgs])
  })
})

describe('createEnrollPublish', () => {
  it('publishes once, on the listener a fresh enrollment opened, at its port', () => {
    const publish = vi.fn()
    const steps = createEnrollPublish(publish)
    steps.listening(bound)
    expect(publish).not.toHaveBeenCalled()
    steps.enrolled({ exitCode: 1 })
    steps.listening(bound)
    expect(publish).not.toHaveBeenCalled()
    steps.enrolled({ exitCode: 0 })
    expect(publish).not.toHaveBeenCalled()
    steps.listening(bound)
    steps.listening(bound)
    expect(publish).toHaveBeenCalledExactlyOnceWith(bound)
  })
})
