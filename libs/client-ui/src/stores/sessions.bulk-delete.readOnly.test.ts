import { beforeAll, beforeEach, expect, it, vi } from 'vitest'
import type { LocalMachineStatus } from '@shared/ipc'

vi.mock('@/lib/monaco', () => ({}))
vi.mock('@/features/files/MonacoEditor', () => ({ releaseFileModel: vi.fn() }))

import { useSessionsStore } from './sessions'
import { LOCAL_READ_ONLY_LINE, localReadOnly } from './localReadOnly'

/** Bulk permanent delete while This Mac is read-only: the first refusal ends the run, whole. */

const invoke = vi.fn()
let push: (status: LocalMachineStatus) => void = () => {}
const removeAll = { removeWorktree: true, deleteBranch: true, discardChanges: false }
const lane = (name: string) => ({
  path: `/repo/${name}.jsonl`,
  title: name,
  worktreePath: `/repo-${name}`,
  mainRepoPath: '/repo',
})
const refusal = (channel: string) =>
  new Error(
    `Error invoking remote method '${channel}': InAppRuntimeRefused: ${LOCAL_READ_ONLY_LINE}`,
  )
const called = (channel: string) => invoke.mock.calls.filter(([c]) => c === channel).length

beforeAll(() => {
  vi.stubGlobal('window', {
    phosphor: {
      invoke,
      piCommand: vi.fn(),
      onSessionPush: () => () => {},
      onLocalMachineChanged: (listener: typeof push) => {
        push = listener
        return () => undefined
      },
    },
  })
  invoke.mockResolvedValue({ mode: 'in-app', migration: 'not-needed' })
  localReadOnly()
})
beforeEach(() => {
  invoke.mockReset()
  invoke.mockImplementation(async (channel: string) =>
    channel === 'sessions:list' || channel === 'pi:listLiveSessions' ? [] : undefined,
  )
  useSessionsStore.setState({ live: {}, disk: {}, deletingSessionKeys: [], bulkDelete: null })
  push({ mode: 'in-app', migration: 'not-needed' })
})

it('a refused checkout removal keeps the transcript and stops before the next lane', async () => {
  invoke.mockImplementation(async (channel: string) => {
    if (channel === 'git:removeWorktree') throw refusal(channel)
    return channel === 'sessions:list' || channel === 'pi:listLiveSessions' ? [] : undefined
  })
  const results = await useSessionsStore
    .getState()
    .deleteManySessions('/repo', [lane('a'), lane('b')], removeAll)
  expect(called('git:removeWorktree')).toBe(1)
  expect(called('sessions:delete')).toBe(0)
  expect(results).toEqual([
    expect.objectContaining({
      path: '/repo/a.jsonl',
      ok: false,
      error: expect.stringContaining(LOCAL_READ_ONLY_LINE),
    }),
  ])
})

it('a refused transcript delete keeps the checkout: read-only refuses before either step', async () => {
  push({ mode: 'in-app', migration: 'consent-needed', readOnly: true })
  invoke.mockImplementation(async (channel: string) => {
    if (channel === 'sessions:delete') throw refusal(channel)
    if (channel === 'git:removeWorktree') return { removed: true }
    return channel === 'sessions:list' || channel === 'pi:listLiveSessions' ? [] : undefined
  })
  const results = await useSessionsStore
    .getState()
    .deleteManySessions('/repo', [lane('a'), lane('b')], removeAll)
  expect(called('git:removeWorktree')).toBe(0)
  expect(called('sessions:delete')).toBe(0)
  expect(results).toEqual([
    expect.objectContaining({
      path: '/repo/a.jsonl',
      ok: false,
      error: expect.stringContaining(LOCAL_READ_ONLY_LINE),
    }),
  ])
})
