import type { FileContent } from '@phosphor/shared/models'

/** One edited file and one new file, as git reports them against HEAD. */
export const CHANGED_FILES: Record<string, string> = { 'src/greet.ts': 'M', 'notes.md': '??' }

const VERSIONS: Record<string, { head: string | null; work: string }> = {
  'src/greet.ts': {
    head: 'export function greet(name: string) {\n  return `Hello ${name}`\n}\n',
    work: 'export function greet(name: string): string {\n  return `Hello, ${name}!`\n}\n',
  },
  'notes.md': { head: null, work: '# Notes\n\nA new file.\n' },
}

/** A changed file's HEAD version (null when new) or its working copy. */
export function changedFile(path: string, version: 'head' | 'work'): FileContent | string | null {
  const file = VERSIONS[path]
  if (!file) throw new Error('Not in the realm fixture.')
  if (version === 'head') return file.head
  return { path, content: file.work, size: file.work.length, mtimeMs: 0, binary: false }
}
