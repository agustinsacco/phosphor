import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { inputFingerprint, type FingerprintInput } from './fingerprint'

let root: string
let input: FingerprintInput
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'fingerprint-'))
  mkdirSync(join(root, 'sessions', 'repo'), { recursive: true })
  writeFileSync(join(root, 'config.json'), '{"recentWorkspaces":[]}')
  input = {
    userData: root,
    routinesFile: 'routines.sqlite',
    sessionsRoot: join(root, 'sessions'),
    folders: [join(root, 'repo')],
    sessionDir: () => join(root, 'sessions', 'repo'),
    desktopVersion: '2.0.0',
  }
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

it('is stable while nothing changes, and changes with prefs, a new transcript or the version', () => {
  const first = inputFingerprint(input)
  expect(inputFingerprint(input)).toBe(first)
  writeFileSync(join(root, 'sessions', 'repo', 'a.jsonl'), '{}')
  const withLane = inputFingerprint(input)
  expect(withLane).not.toBe(first)
  writeFileSync(join(root, 'config.json'), '{"recentWorkspaces":[1]}')
  expect(inputFingerprint(input)).not.toBe(withLane)
  expect(inputFingerprint({ ...input, desktopVersion: '2.0.1' })).not.toBe(inputFingerprint(input))
})
