import { afterEach, expect, it, vi } from 'vitest'
import type { SessionMeta } from '@shared/models'
import { openSidebarConversation, useSavedConversation } from './completionActions'

const local = vi.hoisted(() => ({ readOnly: false, openDiskSession: vi.fn() }))
vi.mock('@/stores/sessions', () => ({
  useSessionsStore: { getState: () => ({ openDiskSession: local.openDiskSession }) },
}))
vi.mock('@/stores/localReadOnly', () => ({ localReadOnly: () => local.readOnly }))
vi.mock('@/stores/remoteLanes', () => ({ alignLaneMachineFilter: vi.fn() }))
vi.mock('@/stores/prompt', () => ({ promptChoice: vi.fn(), presentText: vi.fn() }))

afterEach(() => vi.unstubAllGlobals())

it('does not require checkout restoration to read a removed lane', () => {
  const invoke = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('window', { phosphor: { invoke } })
  openSidebarConversation('/repo', {
    path: '/sessions/legacy.jsonl',
    cwd: '/repo/.phosphor/worktrees/legacy',
    worktreeRemoved: true,
  } as SessionMeta)
  expect(invoke).not.toHaveBeenCalledWith(
    'sessions:restoreWorktree',
    '/repo/.phosphor/worktrees/legacy',
  )
})

it('reads a lane’s saved conversation, with no pi, while This Mac is read-only', () => {
  local.readOnly = true
  const meta = { path: '/sessions/a.jsonl', cwd: '/repo' } as SessionMeta
  openSidebarConversation('/repo', meta)
  expect(useSavedConversation.getState()).toMatchObject({ meta, workspace: '/repo' })
  expect(local.openDiskSession).not.toHaveBeenCalled()
  local.readOnly = false
})
