import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { isLinkLockHolderLive } from '@phosphor/session-runtime/owner-lock/link-lock'
import { acquireIdentityLock, type LockPorts } from './lock'

let dir: string
const uid = process.getuid?.()
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'host-lock-start-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})
const holder = (pid: number, processStart?: string | null) =>
  JSON.stringify({
    pid,
    token: 'a'.repeat(64),
    startedAt: '2026-10-10T00:00:00.000Z',
    ...(processStart === undefined ? {} : { processStart }),
  }) + '\n'

it('records the holder’s process start time', async () => {
  const ports: LockPorts = { pid: 123, isAlive: () => true, processStart: async () => 'start-a' }
  const release = await acquireIdentityLock(dir, uid, ports, '.tailscale-lock')
  const written: unknown = JSON.parse(await readFile(join(dir, '.tailscale-lock'), 'utf8'))
  expect(written).toMatchObject({ pid: 123, processStart: 'start-a' })
  await release()
})

it('reclaims a lock whose live pid now belongs to a different process', async () => {
  await writeFile(join(dir, '.tailscale-lock'), holder(77, 'crashed-writer'), { mode: 0o600 })
  const ports: LockPorts = {
    pid: 123,
    isAlive: () => true,
    processStart: async (pid) => (pid === 77 ? 'unrelated-process' : 'start-a'),
  }
  const release = await acquireIdentityLock(dir, uid, ports, '.tailscale-lock')
  await release()
})

it('keeps a live holder with the same start, or one whose start is unknown', async () => {
  const live = (start: string | null) => ({
    isAlive: () => true,
    processStart: async () => start,
  })
  expect(await isLinkLockHolderLive({ pid: 77, processStart: 'a' }, live('a'))).toBe(true)
  expect(await isLinkLockHolderLive({ pid: 77, processStart: 'a' }, live('b'))).toBe(false)
  expect(await isLinkLockHolderLive({ pid: 77, processStart: 'a' }, live(null))).toBe(true)
  expect(await isLinkLockHolderLive({ pid: 77, processStart: null }, live('b'))).toBe(true)
  expect(await isLinkLockHolderLive({ pid: 77 }, live('b'))).toBe(true)
  expect(
    await isLinkLockHolderLive(
      { pid: 77, processStart: 'a' },
      { ...live('a'), isAlive: () => false },
    ),
  ).toBe(false)
})
