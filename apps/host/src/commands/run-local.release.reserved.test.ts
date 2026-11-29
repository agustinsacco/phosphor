import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import type * as fsPromises from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HOST_SIDECARS } from '@phosphor/shared/host-local'
import { createReservedLane } from '@phosphor/session-runtime/pi/reserved-lane'
import { EXTENSIONS_ROOT } from '../__fixtures__/machine'
import { prepareStateDirectory } from '../lanes/state-dir'
import { createHostLog } from '../machine/log'
import { createHostRuntime, type HostRuntime } from '../session/runtime'
import {
  createLocalDaemon,
  RELEASE_FAILED_RESTARTING,
  ReleaseRefused,
  runtimeReleasePorts,
} from './run-local'
import { localRunMachine } from './__fixtures__/run-local'

/** The standby write's folder sync, held at `open` of `held.folder` until the test lets it go. */
const held = vi.hoisted(() => ({
  folder: undefined as string | undefined,
  gate: undefined as Promise<void> | undefined,
}))
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof fsPromises>()
  return {
    ...actual,
    open: async (...args: Parameters<typeof actual.open>) => {
      const gate = held.gate
      if (gate && args[0] === held.folder) {
        held.gate = undefined
        await gate
      }
      return actual.open(...args)
    },
  }
})

/** Holds the next sync of `folder`; `go` lets it finish, `fail` makes it throw. */
function holdSync(folder: string) {
  let go!: () => void
  let fail!: (error: Error) => void
  held.folder = folder
  held.gate = new Promise<void>((resolve, reject) => {
    go = resolve
    fail = reject
  })
  return { go, fail }
}

const FAKE_PI = join(import.meta.dirname, '../__fixtures__/fake-pi.cjs')
const MODE = { version: 1, enabledAt: new Date(0).toISOString(), shellEnvironment: false } as const

let dir: string
let repo: string
let folder: string
let runtime: HostRuntime | undefined
const hosts: Awaited<ReturnType<typeof localRunMachine>>[] = []

beforeEach(() => {
  dir = mkdtempSync(join(realpathSync(tmpdir()), 'phosphor-host-release-'))
  repo = join(dir, 'harbor')
  folder = join(dir, 'state', 'brain', 'Brain')
  mkdirSync(repo)
  mkdirSync(folder, { recursive: true })
  vi.stubEnv('PI_CODING_AGENT_DIR', join(dir, 'agent'))
  vi.stubEnv('PI_CODING_AGENT_SESSION_DIR', undefined)
  vi.stubEnv('PATH', process.env.PATH)
})
afterEach(async () => {
  held.gate = undefined
  const draining = runtime?.drain('test over')
  void runtime?.drain('test over, hurried')
  await draining
  runtime = undefined
  for (const host of hosts.splice(0)) await host.cleanup()
  vi.unstubAllEnvs()
  rmSync(dir, { recursive: true, force: true })
})

/** A ready Host runtime over the fake pi, with Brain Agent's lane reserved as Brain reserves it. */
function boot() {
  const booted = createHostRuntime(
    {
      pi: { binaryPath: process.execPath, prefixArgs: [FAKE_PI] },
      env: { PATH: process.env.PATH!, HOME: dir, PI_CODING_AGENT_DIR: join(dir, 'agent') },
      roots: [repo],
      resourceRoot: EXTENSIONS_ROOT,
      contextBudget: '',
      machineContext: { kind: 'host', label: 'Harbor', os: 'Linux', repositories: [] },
      log: createHostLog(join(dir, 'logs'), []),
    },
    { dialogs: 'forward' },
  )
  runtime = booted
  booted.life.to('validating')
  booted.life.to('ready')
  return { runtime: booted, reserved: booted.reserve(createReservedLane('brain-agent', folder)) }
}

/** The owner daemon over `host`'s runtime, its release ports wired as `run` wires them. */
async function daemonOver(host: HostRuntime) {
  const machine = await localRunMachine({ enrolled: false, marker: true, heartbeat: 'accepted' })
  hosts.push(machine)
  prepareStateDirectory(machine.state, machine.control.context.uid)
  const { daemon, restartRequested } = createLocalDaemon(
    machine.context(),
    MODE,
    runtimeReleasePorts({ runtime: host }, () => true),
  )
  return {
    daemon,
    restartRequested,
    state: machine.state,
    marker: join(machine.state, HOST_SIDECARS.standby),
  }
}

async function settled(client: { activity: { busy: boolean } } | undefined) {
  for (let i = 0; i < 200 && client?.activity.busy; i++) await sleep(25)
  expect(client?.activity.busy).toBe(false)
}

describe('machine.owner release beside Brain Agent’s reserved lane', { timeout: 30_000 }, () => {
  it('releases with no visible lane while the reserved lane sits idle after Defrag, and the restart drain stops it', async () => {
    const { runtime, reserved } = boot()
    const agent = await reserved.open({ name: 'Brain Agent' }, () => {})
    expect(
      (await reserved.command(agent.sessionId, { type: 'prompt', message: 'Defrag' })).success,
    ).toBe(true)
    await settled(reserved.client(agent.sessionId))
    expect(runtime.list()).toEqual([])
    const { daemon, marker } = await daemonOver(runtime)

    expect(await daemon.release()).toBe(true)
    expect(existsSync(marker)).toBe(true)
    await runtime.drain('restart in standby')
    expect(reserved.client(agent.sessionId)).toBeUndefined()
  })

  it('refuses while Brain Agent works, then releases once its turn settles', async () => {
    const { runtime, reserved } = boot()
    const agent = await reserved.open({ name: 'Brain Agent' }, () => {})
    await reserved.command(agent.sessionId, { type: 'prompt', message: 'stream the defrag' })
    const { daemon, marker } = await daemonOver(runtime)

    await expect(daemon.release()).rejects.toThrow(ReleaseRefused)
    await expect(daemon.release()).rejects.toThrow('Brain Agent is working')
    expect(existsSync(marker)).toBe(false)

    await reserved.command(agent.sessionId, { type: 'abort' })
    await settled(reserved.client(agent.sessionId))
    expect(await daemon.release()).toBe(true)
  })

  it('still refuses for a visible lane and counts only visible lanes', async () => {
    const { runtime, reserved } = boot()
    const agent = await reserved.open({ name: 'Brain Agent' }, () => {})
    await reserved.command(agent.sessionId, { type: 'get_state' })
    await runtime.start({ repository: repo })
    const { daemon, marker } = await daemonOver(runtime)

    await expect(daemon.release()).rejects.toThrow("Stop this machine's 1 running lane first.")
    expect(existsSync(marker)).toBe(false)
  })

  it('fences new work from the moment it accepts, before the standby write finishes, and drains before unlocking', async () => {
    const { runtime, reserved } = boot()
    const agent = await reserved.open({ name: 'Brain Agent' }, () => {})
    await reserved.command(agent.sessionId, { type: 'prompt', message: 'Defrag' })
    await settled(reserved.client(agent.sessionId))
    const { daemon, state, marker } = await daemonOver(runtime)
    const sync = holdSync(state)

    const release = daemon.release()
    expect(held.gate).toBeUndefined()
    // Brain Defrag's read before its prompt still answers; the prompt never reaches pi.
    expect((await reserved.command(agent.sessionId, { type: 'get_state' })).success).toBe(true)
    await expect(
      reserved.command(agent.sessionId, { type: 'prompt', message: 'Defrag again' }),
    ).rejects.toThrow('New work cannot start')
    expect(reserved.client(agent.sessionId)?.activity.busy).toBe(false)
    await expect(runtime.start({ repository: repo })).rejects.toThrow('takes no new work')
    expect((await reserved.command(agent.sessionId, { type: 'abort' })).success).toBe(true)

    sync.go()
    expect(await release).toBe(true)
    expect(existsSync(marker)).toBe(true)
    await runtime.drain('restart in standby')
    expect(reserved.client(agent.sessionId)).toBeUndefined()
  })

  it('lifts the fence when the standby write fails and its marker is removed again', async () => {
    const { runtime, reserved } = boot()
    const agent = await reserved.open({ name: 'Brain Agent' }, () => {})
    await reserved.command(agent.sessionId, { type: 'get_state' })
    await settled(reserved.client(agent.sessionId))
    const { daemon, state, marker } = await daemonOver(runtime)
    const sync = holdSync(state)

    const release = daemon.release()
    expect(held.gate).toBeUndefined()
    await expect(
      reserved.command(agent.sessionId, { type: 'prompt', message: 'Defrag' }),
    ).rejects.toThrow('New work cannot start')
    sync.fail(Object.assign(new Error('disk gone'), { code: 'EIO' }))
    await expect(release).rejects.toThrow('disk gone')

    expect(existsSync(marker)).toBe(false)
    expect(
      (await reserved.command(agent.sessionId, { type: 'prompt', message: 'Defrag' })).success,
    ).toBe(true)
    await settled(reserved.client(agent.sessionId))
  })

  it('stays fenced and asks for the restart when the failed write’s marker removal cannot be proven', async () => {
    const { runtime, reserved } = boot()
    const agent = await reserved.open({ name: 'Brain Agent' }, () => {})
    await reserved.command(agent.sessionId, { type: 'get_state' })
    const { daemon, restartRequested, state } = await daemonOver(runtime)
    let restarted = false
    void restartRequested.then(() => (restarted = true))
    const write = holdSync(state)

    const release = daemon.release()
    expect(held.gate).toBeUndefined()
    const removal = holdSync(state)
    write.fail(Object.assign(new Error('disk gone'), { code: 'EIO' }))
    await vi.waitFor(() => expect(held.gate).toBeUndefined())
    removal.fail(Object.assign(new Error('disk still gone'), { code: 'EIO' }))

    await expect(release).rejects.toThrow(ReleaseRefused)
    await expect(release).rejects.toThrow(RELEASE_FAILED_RESTARTING)
    // The refusal is answered first; the restart's drain follows, and nothing starts before it.
    expect(restarted).toBe(false)
    await vi.waitFor(() => expect(restarted).toBe(true))
    await expect(runtime.start({ repository: repo })).rejects.toThrow('takes no new work')
    await expect(
      reserved.command(agent.sessionId, { type: 'prompt', message: 'Defrag' }),
    ).rejects.toThrow('New work cannot start')
    await runtime.drain('restart in standby')
    expect(reserved.client(agent.sessionId)).toBeUndefined()
  })
})
