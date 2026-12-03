import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { LEGACY_SKILL_SIDECAR, SKILL_SIDECAR } from '@phosphor/shared/host-protocol-skill-share'
import { listSkillFiles } from './bundle-files'

let root: string
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'skill-files-'))
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

it('lists what Export copies: files before folders, nested, with sizes', async () => {
  await writeFile(join(root, 'SKILL.md'), 'body')
  await mkdir(join(root, 'references', 'deep'), { recursive: true })
  await writeFile(join(root, 'references', 'a.md'), 'abc')
  await writeFile(join(root, 'references', 'deep', 'b.json'), '{}')
  for (const skipped of ['.cache', 'node_modules']) {
    await mkdir(join(root, skipped))
    await writeFile(join(root, skipped, 'x'), 'x')
  }
  await writeFile(join(root, SKILL_SIDECAR), '{}')
  await writeFile(join(root, 'references', LEGACY_SKILL_SIDECAR), '{}')
  await symlink(join(root, 'SKILL.md'), join(root, 'alias.md'))
  await symlink(join(root, 'references'), join(root, 'linked'))
  expect(await listSkillFiles(root)).toEqual([
    { path: 'SKILL.md', size: 4 },
    { path: 'references/a.md', size: 3 },
    { path: 'references/deep/b.json', size: 2 },
  ])
})

it('stops at the limit and lists nothing for a missing folder', async () => {
  await writeFile(join(root, 'SKILL.md'), 'body')
  await mkdir(join(root, 'references'))
  await writeFile(join(root, 'references', 'a.md'), 'abc')
  expect(await listSkillFiles(root, 1)).toEqual([{ path: 'SKILL.md', size: 4 }])
  expect(await listSkillFiles(join(root, 'absent'))).toEqual([])
})
