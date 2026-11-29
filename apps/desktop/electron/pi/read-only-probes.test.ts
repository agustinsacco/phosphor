import { beforeAll, expect, it, vi } from 'vitest'
const spawned = vi.hoisted(() => ({ clients: 0 }))
vi.mock('./desktop-rpc-client', () => ({
  PiRpcClient: class {
    constructor() {
      spawned.clients++
    }
    spawn(): void {}
    request(): Promise<never> {
      return Promise.reject(new Error('pi answered'))
    }
    dispose(): Promise<void> {
      return Promise.resolve()
    }
  },
}))
import { IN_APP_READ_ONLY, decideLocalRuntimeMode } from '../local-machine/mode'
import { listModelsViaRpc } from './model-catalogue'
import { probeCommands } from './commands'
import { runPrintMode } from './print-mode'
import { startJob, startPrintModeJob } from './package-jobs'

/** Read-only in-app: the pi probes and runs outside the registry start no pi. */

beforeAll(() => decideLocalRuntimeMode('in-app', { readOnly: true }))

it('asks pi for neither its models nor its commands', async () => {
  await expect(listModelsViaRpc('/bin/pi')).rejects.toThrow(IN_APP_READ_ONLY)
  await expect(probeCommands({ binaryPath: '/bin/pi' })).rejects.toThrow(IN_APP_READ_ONLY)
  expect(spawned.clients).toBe(0)
})

it('runs no pi print mode and no package job', async () => {
  expect(await runPrintMode('/bin/pi', ['-p', 'hi'], { cwd: '/tmp', env: {} })).toEqual({
    stdout: '',
    error: IN_APP_READ_ONLY,
  })
  const sender = { id: 1, isDestroyed: () => false, send: vi.fn() }
  for (const job of [
    () => startJob(sender, '/bin/pi', ['install', 'npm:x'], { cwd: '/tmp', env: {} }),
    () =>
      startPrintModeJob(sender, '/bin/pi', ['-p', 'x'], { cwd: '/tmp', env: {}, timeoutMs: 1000 }),
  ])
    expect(job()).toEqual({ jobId: expect.any(String) })
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(JSON.stringify(sender.send.mock.calls)).toContain(IN_APP_READ_ONLY)
})
