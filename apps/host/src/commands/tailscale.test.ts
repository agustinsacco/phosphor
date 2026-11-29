import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  rmdirSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir, userInfo } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeMachine, type FakeMachine } from '../__fixtures__/machine'
import type { ProbeResult } from '../machine/probe'
import { acquireTailscaleLock } from '../control/lock'
import { runTailscale } from './tailscale'

let machine: FakeMachine
beforeEach(() => {
  machine = fakeMachine()
  machine.writeConfig({ ...machine.config, api: { port: 50001 } })
})
afterEach(() => machine.cleanup())
const name = 'bee.tail123.ts.net'
const port = 50001
const status = JSON.stringify({
  BackendState: 'Running',
  Self: { DNSName: `${name}.` },
  CertDomains: [name],
})
const ours = JSON.stringify({
  TCP: { [port]: { HTTPS: true } },
  Web: { [`${name}:${port}`]: { Handlers: { '/': { Proxy: `http://127.0.0.1:${port}` } } } },
})
const other = JSON.stringify({ TCP: { [port]: { TCPForward: 'localhost:22' } } })
const funnel = JSON.stringify({ AllowFunnel: { [`${name}:${port}`]: true } })
function fake(
  initial: string,
  after = initial,
  code = 0,
  statusText = status,
  extra: Partial<ProbeResult> = {},
  operator = userInfo().username,
) {
  let changed = false
  const probe = vi.fn(async (_file: string, args: readonly string[]): Promise<ProbeResult> => {
    if (args[0] === 'debug')
      return {
        stdout: JSON.stringify({ OperatorUser: operator }),
        stderr: '',
        code: 0,
        signal: null,
        timedOut: false,
        truncated: false,
      }
    const mutation = args[1] !== 'status' && args[0] !== 'status'
    const stdout =
      args[0] === 'status' ? statusText : mutation ? 'private output' : changed ? after : initial
    if (mutation) changed = true
    return {
      stdout,
      stderr: 'private output',
      code: mutation ? code : 0,
      signal: null,
      timedOut: false,
      truncated: false,
      ...(mutation ? extra : {}),
    }
  })
  return { probe, which: vi.fn(async (): Promise<string | null> => '/fake/tailscale') }
}
const context = () => ({
  configPath: machine.configPath,
  env: machine.hostEnv,
  platform: 'linux' as const,
  uid: process.getuid?.(),
})
const mutationArgs = (action: 'enable' | 'disable') =>
  action === 'enable'
    ? ['serve', '--bg', `--https=${port}`, `http://127.0.0.1:${port}`]
    : ['serve', `--https=${port}`, 'off']
const calls = (ports: ReturnType<typeof fake>) =>
  ports.probe.mock.calls.map((call) => call[1]).filter((args) => args[0] !== 'debug')

describe('phosphor tailscale', () => {
  it.each(['enable', 'disable'] as const)(
    'runs exact %s argv and reads both statuses back',
    async (action) => {
      const ports = fake(action === 'enable' ? '{}' : ours, action === 'enable' ? ours : '{}')
      expect((await runTailscale(context(), action, ports)).exitCode).toBe(0)
      expect(calls(ports)).toEqual([
        ['status', '--json'],
        ['serve', 'status', '--json'],
        mutationArgs(action),
        ['status', '--json'],
        ['serve', 'status', '--json'],
      ])
    },
  )
  it.each(['enable', 'disable'] as const)('%s is idempotent', async (action) => {
    const ports = fake(action === 'enable' ? ours : '{}')
    expect((await runTailscale(context(), action, ports)).exitCode).toBe(0)
    expect(calls(ports)).toEqual([
      ['status', '--json'],
      ['serve', 'status', '--json'],
    ])
  })
  it.each(['enable', 'disable'] as const)(
    '%s refuses other routes and Funnel without running a mutation',
    async (action) => {
      for (const initial of [other, funnel]) {
        const ports = fake(initial)
        const found = await runTailscale(context(), action, ports)
        expect(found.exitCode).toBe(78)
        expect(found.message).toContain(
          `Port ${port}: the Host will not replace a route it did not make.`,
        )
        if (initial === funnel)
          expect(found.message).toContain(
            'Turn off Funnel because it would publish the Host to the internet.',
          )
        expect(calls(ports)).toEqual([
          ['status', '--json'],
          ['serve', 'status', '--json'],
        ])
      }
    },
  )
  it.each(['status', 'enable', 'disable'] as const)(
    '%s refuses an unusable self name without running a mutation',
    async (action) => {
      // A route keyed by an empty name classifies as ours without a usable name.
      const nameless = JSON.stringify({
        TCP: { [port]: { HTTPS: true } },
        Web: { [`:${port}`]: { Handlers: { '/': { Proxy: `http://127.0.0.1:${port}` } } } },
      })
      for (const initial of ['{}', 'bad', nameless]) {
        const ports = fake(
          initial,
          ours,
          0,
          JSON.stringify({
            BackendState: 'Running',
            Self: { DNSName: 'BEE.tail123.ts.net.' },
            CertDomains: [name],
          }),
        )
        const found = await runTailscale(context(), action, ports)
        expect(found.exitCode).toBe(69)
        expect(found.message).toContain(
          'Tailscale did not report a usable .ts.net name for this machine; check tailscale status.',
        )
        expect(calls(ports)).toEqual([
          ['status', '--json'],
          ['serve', 'status', '--json'],
        ])
        if (action === 'status') expect(found.message).toContain('Endpoint: null')
      }
    },
  )
  it.each(['enable', 'disable'] as const)(
    '%s keeps route refusals ahead of an unusable self name',
    async (action) => {
      for (const initial of [other, funnel]) {
        const ports = fake(
          initial,
          initial,
          0,
          JSON.stringify({
            BackendState: 'Running',
            Self: { DNSName: 'BEE.tail123.ts.net.' },
            CertDomains: [name],
          }),
        )
        const found = await runTailscale(context(), action, ports)
        expect(found.exitCode).toBe(78)
        expect(found.message).toContain('the Host will not replace a route it did not make')
        expect(calls(ports)).toEqual([
          ['status', '--json'],
          ['serve', 'status', '--json'],
        ])
      }
    },
  )
  it.each(['enable', 'disable'] as const)('%s requires verified readback', async (action) => {
    const ports = fake(action === 'enable' ? '{}' : ours)
    const found = await runTailscale(context(), action, ports)
    expect(found.exitCode).toBe(75)
    expect(found.message).toContain('could not be verified')
    expect(calls(ports)).toHaveLength(5)
  })
  it.each(['enable', 'disable'] as const)(
    '%s handles exit code and probe failures without output leaks or sudo',
    async (action) => {
      for (const extra of [
        { code: 1 },
        { timedOut: true },
        { truncated: true },
        { error: 'private' },
        { signal: 'SIGKILL' as const },
      ]) {
        const ports = fake(action === 'enable' ? '{}' : ours, '{}', extra.code ?? 0, status, extra)
        const found = await runTailscale(context(), action, ports)
        expect(found.exitCode).toBe(75)
        expect(found.message).toContain('sudo tailscale set --operator=$USER')
        expect(found.message).not.toContain('private')
        expect(calls(ports)).toHaveLength(3)
      }
      const found = await runTailscale(
        { ...context(), platform: 'darwin' },
        action,
        fake(action === 'enable' ? '{}' : ours, '{}', 1),
      )
      expect(found.message).not.toContain('sudo')
    },
  )
  it.each(['status', 'enable', 'disable'] as const)(
    '%s handles missing, stopped, no HTTPS, unknown route and invalid config',
    async (action) => {
      const missing = fake('{}')
      missing.which.mockResolvedValue(null)
      expect((await runTailscale(context(), action, missing)).exitCode).toBe(69)
      expect(missing.probe).not.toHaveBeenCalled()
      for (const text of [
        '{"BackendState":"Stopped"}',
        '{"BackendState":"Running","CertDomains":[]}',
      ]) {
        const ports = fake('{}', '{}', 0, text)
        const found = await runTailscale(context(), action, ports)
        expect(found.exitCode).toBe(69)
        expect(found.message).toContain(
          text.includes('Stopped') ? 'Tailscale is stopped' : 'Tailscale HTTPS is not available',
        )
        expect(calls(ports).every((args) => args.includes('status'))).toBe(true)
      }
      const unknown = fake('bad')
      expect((await runTailscale(context(), action, unknown)).exitCode).toBe(69)
      expect(calls(unknown)).toHaveLength(2)
      machine.writeConfig({ version: 99 })
      const ports = fake('{}')
      expect((await runTailscale(context(), action, ports)).exitCode).toBe(78)
      expect(ports.probe).not.toHaveBeenCalled()
    },
  )
  it.each([
    [ours, 0, `https://${name}:${port}`],
    ['{}', 69, 'null'],
    [other, 69, 'null'],
    [funnel, 69, 'null'],
    ['bad', 69, 'null'],
  ] as const)('status reports state and endpoint for %s', async (initial, code, endpoint) => {
    const found = await runTailscale(context(), 'status', fake(initial))
    expect(found.exitCode).toBe(code)
    expect(found.message).toContain(`Endpoint: ${endpoint}`)
    expect(found.message).not.toContain('private')
  })
})

describe('the Host-wide Tailscale lock', () => {
  it('refuses a change while another change holds it, without running tailscale', async () => {
    const release = await acquireTailscaleLock(machine.configPath, process.getuid?.())
    try {
      for (const action of ['enable', 'disable'] as const) {
        const ports = fake('{}', ours)
        const found = await runTailscale(context(), action, ports)
        expect(found).toMatchObject({ exitCode: 75 })
        expect(found.message).toContain('Another Tailscale change is running')
        // A reused pid never clears on its own: the refusal names the pid and the file.
        expect(found.message).toContain(`(pid ${process.pid})`)
        expect(found.message).toContain('.tailscale-lock and retry')
        expect(ports.probe).not.toHaveBeenCalled()
      }
      expect((await runTailscale(context(), 'status', fake(ours))).exitCode).toBe(0)
    } finally {
      await release()
    }
    expect((await runTailscale(context(), 'enable', fake('{}', ours))).exitCode).toBe(0)
  })

  it('changes the route of the port it is given, not api.port on disk', async () => {
    const bound = 47999
    const at = JSON.stringify({
      TCP: { [bound]: { HTTPS: true } },
      Web: { [`${name}:${bound}`]: { Handlers: { '/': { Proxy: `http://127.0.0.1:${bound}` } } } },
    })
    const ports = fake('{}', at)
    expect((await runTailscale(context(), 'enable', ports, { port: bound })).exitCode).toBe(0)
    expect(calls(ports)).toContainEqual([
      'serve',
      '--bg',
      `--https=${bound}`,
      `http://127.0.0.1:${bound}`,
    ])
  })
})

describe('the write path', () => {
  it('shares one lock between a config and a symlink to it in another folder', async () => {
    const other = realpathSync(mkdtempSync(join(tmpdir(), 'phosphor-link-')))
    const link = join(other, 'config.json')
    symlinkSync(machine.configPath, link)
    const release = await acquireTailscaleLock(machine.configPath, process.getuid?.())
    try {
      const ports = fake('{}', ours)
      const found = await runTailscale({ ...context(), configPath: link }, 'enable', ports)
      expect(found.message).toContain('Another Tailscale change is running')
      expect(ports.probe).not.toHaveBeenCalled()
    } finally {
      await release()
      rmSync(other, { recursive: true, force: true })
    }
  })

  it('names the exact file a crashed change left behind', async () => {
    const identity = join(dirname(machine.configPath), 'identity')
    mkdirSync(identity, { recursive: true, mode: 0o700 })
    // A holder whose process is gone, and the recovery gate its crash left.
    writeFileSync(
      join(identity, '.tailscale-lock'),
      JSON.stringify({ pid: 2147483646, token: 'a'.repeat(64), startedAt: new Date(0) }) + '\n',
      { mode: 0o600 },
    )
    const gate = join(identity, '.tailscale-lock-recovery')
    mkdirSync(gate)
    const old = new Date(Date.now() - 3_600_000)
    utimesSync(gate, old, old)
    const found = await runTailscale(context(), 'enable', fake('{}', ours))
    expect(found).toMatchObject({ exitCode: 75 })
    expect(found.message).toContain(`rmdir ${gate}`)
    rmdirSync(gate)
    // With the gate gone, the dead holder is reclaimed on its own.
    expect((await runTailscale(context(), 'enable', fake('{}', ours))).exitCode).toBe(0)
  })

  it('refuses before the write once the caller has closed', async () => {
    const ports = fake('{}', ours)
    const found = await runTailscale(context(), 'enable', ports, { open: () => false })
    expect(found.message).toContain('shutting down')
    expect(calls(ports).some((args) => args.includes('--bg'))).toBe(false)
  })

  it('on Linux checks the operator under the lock, right before every write', async () => {
    const ports = fake('{}', ours, 0, status, {}, 'root')
    const found = await runTailscale(context(), 'enable', ports, { user: 'ada' })
    expect(found).toMatchObject({ exitCode: 75, message: 'Run: sudo tailscale set --operator=ada' })
    expect(calls(ports).some((args) => args.includes('--bg'))).toBe(false)
    const already = fake(ours, ours, 0, status, {}, 'root')
    expect((await runTailscale(context(), 'enable', already, { user: 'ada' })).exitCode).toBe(0)
  })
})

it('refuses the write when shutdown begins during the Linux operator probe', async () => {
  let open = true
  const ports = fake('{}', ours)
  const probe = ports.probe.getMockImplementation()!
  ports.probe.mockImplementation(async (file: string, args: readonly string[]) => {
    // A 410 closes the listener while the operator probe runs.
    if (args[0] === 'debug') open = false
    return probe(file, args)
  })
  const found = await runTailscale(context(), 'enable', ports, { open: () => open })
  expect(found.message).toContain('shutting down')
  expect(calls(ports).some((args) => args.includes('--bg'))).toBe(false)
})
