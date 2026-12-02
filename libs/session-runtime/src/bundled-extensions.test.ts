import { describe, expect, it } from 'vitest'
import { readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { BUNDLED_EXTENSION_FILES, bundledExtensions } from './bundled-extensions'

const root = resolve(import.meta.dirname, '../../..')

describe('bundledExtensions', () => {
  it('includes production extension entry points, without helpers, tests or optional packages', () => {
    // Modules imported by an extension, not loaded separately with -e:
    // Budget/files/global/ledger/swarm/lane-prs helpers belong to context-breakdown; store/snapshot helpers to artifacts;
    // main-checkout is the worktree detector shared by worktree-paths and context-files;
    // status-keys is the shared wire vocabulary, imported by producers and consumers;
    // subagent-children is context-breakdown's, and what pi-subagents children load.
    const imported = new Set([
      'context-budget.ts',
      'context-files.ts',
      'main-checkout.ts',
      'global-context.ts',
      'message-ledger.ts',
      'swarm.ts',
      'lane-prs.ts',
      'artifact-write.ts',
      'artifact-store.ts',
      'subagent-snapshot.ts',
      'status-keys.ts',
      'pi-api.ts',
      'subagent-children.ts',
    ])
    // Opt-in Brain resources are bundled separately, never added to every session.
    const optional = new Set([
      'brain.ts',
      'brain-agent-guard.ts',
      'brain-fork-guard.ts',
      'brain-curator.ts',
      'brain-curator-writes.ts',
    ])
    // Agent-control stubs ship in pi-ext, but no spawn loads them yet.
    const unloaded = new Set([
      'phosphor.ts',
      'op-channel.ts',
      'op-output.ts',
      'lane-controls.ts',
      'directives.ts',
      'live-context.ts',
    ])
    const files = readdirSync(join(root, 'libs/pi-extensions/pi-ext')).filter(
      (name) =>
        name.endsWith('.ts') &&
        !name.endsWith('.test.ts') &&
        !imported.has(name) &&
        !optional.has(name) &&
        !unloaded.has(name),
    )
    expect([...BUNDLED_EXTENSION_FILES].sort()).toEqual(files.sort())
    expect(BUNDLED_EXTENSION_FILES).toHaveLength(6)
  })

  it('uses the supplied development, packaged or standalone resource root', () => {
    for (const base of [
      join(root, 'libs/pi-extensions'),
      join(root, 'resources'),
      join(root, 'host', 'version with spaces'),
    ]) {
      expect(bundledExtensions(base)).toEqual(
        BUNDLED_EXTENSION_FILES.map((name) => join(base, 'pi-ext', name)),
      )
    }
  })

  it('returns a new array so a caller cannot change later sessions', () => {
    bundledExtensions(root).pop()
    expect(bundledExtensions(root)).toHaveLength(6)
  })
})
