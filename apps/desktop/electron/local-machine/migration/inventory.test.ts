import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { loadSqlite } from '@phosphor/session-runtime/sqlite'
import { planFacts } from './__fixtures__/plan-facts'
import { scanInventory } from './inventory'

let root: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'inventory-'))
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

it('counts the folders and the lanes the move would plan, and leaves no scratch behind', async () => {
  let seen: string | null | undefined
  const counts = await scanInventory({
    migrationDir: root,
    routinesFile: join(root, 'routines.sqlite'),
    scan: async ({ backupDir, routinesCopy }) => {
      seen = routinesCopy
      expect(existsSync(backupDir)).toBe(true)
      return planFacts()
    },
  })
  expect(counts).toEqual({ folders: 2, lanes: 5 })
  expect(seen).toBeNull()
  expect(existsSync(join(root, 'inventory'))).toBe(false)
})

it('reads routines from a consistent snapshot, WAL included', async () => {
  const { DatabaseSync } = loadSqlite()
  const live = new DatabaseSync(join(root, 'routines.sqlite'))
  live.exec('PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0;')
  live.exec('CREATE TABLE routines (id TEXT PRIMARY KEY, data TEXT)')
  live.exec(`INSERT INTO routines VALUES ('r1', '{}')`)
  let rows = -1
  try {
    await scanInventory({
      migrationDir: root,
      routinesFile: join(root, 'routines.sqlite'),
      scan: async ({ routinesCopy }) => {
        // The scan copies this one file (scan-routines.ts): it must stand alone, WAL included.
        const alone = join(root, 'alone.sqlite')
        copyFileSync(routinesCopy!, alone)
        const copy = new DatabaseSync(alone, { readOnly: true })
        try {
          rows = (copy.prepare('SELECT count(*) AS n FROM routines').get() as { n: number }).n
        } catch {
          rows = 0
        }
        copy.close()
        return planFacts()
      },
    })
  } finally {
    live.close()
  }
  expect(rows).toBe(1)
})

it('scans every time and writes nothing beside its scratch', async () => {
  const scan = vi.fn(async () => planFacts())
  const input = { migrationDir: root, routinesFile: join(root, 'routines.sqlite'), scan }
  await scanInventory(input)
  await scanInventory(input)
  expect(scan).toHaveBeenCalledTimes(2)
  expect(readdirSync(root)).toEqual([])
})

it('an expired scan does not start, and leaves nothing behind', async () => {
  const scan = vi.fn(async () => planFacts())
  const expired = AbortSignal.abort('budget')
  await expect(
    scanInventory({
      migrationDir: root,
      routinesFile: join(root, 'r.sqlite'),
      scan,
      signal: expired,
    }),
  ).rejects.toThrow()
  expect(scan).not.toHaveBeenCalled()
  expect(readdirSync(root)).toEqual([])
})

it('hands the scan its signal and clears a scratch folder a quit left behind', async () => {
  mkdirSync(join(root, 'inventory'), { recursive: true })
  writeFileSync(join(root, 'inventory', 'stale.sqlite'), 'x')
  const budget = new AbortController()
  let seen: AbortSignal | undefined
  let stale = true
  await scanInventory({
    migrationDir: root,
    routinesFile: join(root, 'r.sqlite'),
    signal: budget.signal,
    scan: async (input) => {
      seen = input.signal
      stale = existsSync(join(root, 'inventory', 'stale.sqlite'))
      return planFacts()
    },
  })
  expect(seen).toBe(budget.signal)
  expect(stale).toBe(false)
  expect(readdirSync(root)).toEqual([])
})
