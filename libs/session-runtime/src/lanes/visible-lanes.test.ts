import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { sessionDirNameForCwd } from '../pi/pi-paths'
import { discoverRetainedWorkspaces, discoverRetainedWorkspacesStrict } from './visible-lanes'

let root: string
const REPO = '/fx/repo'
const GONE = `${REPO}/.phosphor/worktrees/gone`
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'retained-'))
  const dir = join(root, sessionDirNameForCwd(GONE))
  mkdirSync(dir)
  writeFileSync(join(dir, 'a.jsonl'), `${JSON.stringify({ type: 'session', cwd: GONE })}\n`)
  writeFileSync(join(dir, 'b.jsonl'), 'not json\n')
})
afterEach(() => {
  for (const name of [root, join(root, sessionDirNameForCwd(GONE))]) chmodSync(name, 0o700)
  rmSync(root, { recursive: true, force: true })
})

it('finds a removed worktree from its transcript header; a malformed file is not a lane', async () => {
  expect(await discoverRetainedWorkspacesStrict(REPO, root)).toEqual([GONE])
  expect(await discoverRetainedWorkspacesStrict(REPO, join(root, 'missing'))).toEqual([])
})

it('strict discovery rejects an unreadable directory the lenient one skips', async () => {
  chmodSync(join(root, sessionDirNameForCwd(GONE)), 0o000)
  expect(await discoverRetainedWorkspaces(REPO, root)).toEqual([])
  await expect(discoverRetainedWorkspacesStrict(REPO, root)).rejects.toThrow()
})

it('strict discovery rejects an unreadable sessions root', async () => {
  chmodSync(root, 0o000)
  await expect(discoverRetainedWorkspacesStrict(REPO, root)).rejects.toThrow()
})
