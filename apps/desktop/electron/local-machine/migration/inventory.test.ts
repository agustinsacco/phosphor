import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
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
