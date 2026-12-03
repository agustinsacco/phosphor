import { expect, it } from 'vitest'
import { skillFileRows, skillLinkPath } from './skillFileRows'

it('nests files under their folders, with each folder totalled', () => {
  expect(
    skillFileRows([
      { path: 'SKILL.md', size: 10 },
      { path: 'references/a.md', size: 3 },
      { path: 'references/deep/b.json', size: 2 },
      { path: 'scripts/run.sh', size: 5 },
    ]),
  ).toEqual([
    { kind: 'file', path: 'SKILL.md', name: 'SKILL.md', depth: 0, size: 10 },
    { kind: 'folder', path: 'references', name: 'references', depth: 0, files: 2, size: 5 },
    { kind: 'file', path: 'references/a.md', name: 'a.md', depth: 1, size: 3 },
    { kind: 'folder', path: 'references/deep', name: 'deep', depth: 1, files: 1, size: 2 },
    { kind: 'file', path: 'references/deep/b.json', name: 'b.json', depth: 2, size: 2 },
    { kind: 'folder', path: 'scripts', name: 'scripts', depth: 0, files: 1, size: 5 },
    { kind: 'file', path: 'scripts/run.sh', name: 'run.sh', depth: 1, size: 5 },
  ])
})

it('resolves a link against the file that holds it and refuses one that leaves the skill', () => {
  expect(skillLinkPath('SKILL.md', 'references/a.md')).toBe('references/a.md')
  expect(skillLinkPath('references/a.md', 'b.md')).toBe('references/b.md')
  expect(skillLinkPath('references/a.md', '../SKILL.md')).toBe('SKILL.md')
  expect(skillLinkPath('references/a.md', './deep/./c.md')).toBe('references/deep/c.md')
  for (const outside of ['../x.md', '/etc/hosts', '~/.pi/agent/x.md', 'C:/x.md'])
    expect(skillLinkPath('SKILL.md', outside)).toBeNull()
})
