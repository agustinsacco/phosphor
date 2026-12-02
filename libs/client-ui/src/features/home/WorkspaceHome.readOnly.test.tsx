// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { LocalMachineStatus } from '@shared/ipc'
import { useRemoteLanesStore } from '@/stores/remoteLanes'
import { homeDraftKey, useDraftsStore } from '@/stores/drafts'

vi.mock('@/features/sessions/startChat', () => ({
  startChat: vi.fn(),
  prefetchTrunk: vi.fn(),
  newChatBranchName: vi.fn(() => ({ branch: 'phosphor/draft' })),
}))
vi.mock('./LaneBoard', () => ({
  LaneBoard: () => null,
  useLaneBoard: () => ({ board: { lanes: [] }, lanes: [] }),
}))
vi.mock('./laneState', () => ({ boardHeadline: () => null }))
vi.mock('./Ledger', () => ({ Ledger: () => null }))
vi.mock('./HomeModelPicker', () => ({ HomeModelPicker: () => null }))
vi.mock('@/features/workspaces/WorkspaceChip', () => ({ WorkspaceChip: () => null }))
vi.mock('@/features/worktrees/BranchControl', () => ({ BranchControl: () => null }))
vi.mock('@/features/chat/composer/ContextSourcesMenu', () => ({ ContextSourcesMenu: () => null }))
vi.mock('@/features/chat/composer/useSlashMenu', () => ({ useSlashMenu: () => ({}) }))
vi.mock('@/features/chat/composer/ComposerInput', () => ({
  ComposerInput: ({ onSubmit }: { onSubmit: () => void }) => (
    <button onClick={onSubmit}>Send draft</button>
  ),
}))

/** This Mac's home while main reports `readOnly`: no lane can start from it. */

const LINE = 'Answer the merge question in Settings → Advanced first.'
let root: Root
let container: HTMLDivElement
let status: LocalMachineStatus

beforeEach(() => {
  vi.resetModules()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  Element.prototype.scrollIntoView = vi.fn()
  Object.defineProperty(window, 'phosphor', {
    configurable: true,
    value: {
      invoke: vi.fn(async (channel: string) =>
        channel === 'app:localMachine'
          ? status
          : channel === 'app:userInfo'
            ? { username: 'test' }
            : null,
      ),
      onLocalMachineChanged: () => () => undefined,
    },
  })
  useRemoteLanesStore.setState({ filter: 'local', hosts: {} })
  useDraftsStore.getState().setText(homeDraftKey('/ws'), 'Fix the build')
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.restoreAllMocks()
})

async function renderHome(): Promise<void> {
  const { WorkspaceHome } = await import('./WorkspaceHome')
  await act(async () => root.render(<WorkspaceHome workspacePath="/ws" />))
  await act(async () => {})
}

const button = (text: string) =>
  [...container.querySelectorAll('button')].find((b) => b.textContent === text)

it('disables This Mac’s start composer and New lane with one line', async () => {
  status = { mode: 'in-app', migration: 'consent-needed', notice: 'other-daemon', readOnly: true }
  await renderHome()
  const composer = container.querySelector<HTMLFieldSetElement>('.start-composer fieldset')
  expect(composer?.disabled).toBe(true)
  expect(button('New lane')?.disabled).toBe(true)
  expect(container.querySelector('.start-composer [role=status]')?.textContent).toBe(LINE)
  expect(container.textContent).toContain('Continue setup in Settings → Advanced')
})

it('leaves the start composer as it was without the field', async () => {
  status = { mode: 'in-app', migration: 'consent-needed', notice: 'other-daemon' }
  await renderHome()
  expect(container.querySelector<HTMLFieldSetElement>('.start-composer fieldset')?.disabled).toBe(
    false,
  )
  expect(button('New lane')?.disabled).toBe(false)
  expect(container.textContent).not.toContain(LINE)
})

it('names the other service under the composer when Desktop cannot release it', async () => {
  status = {
    mode: 'in-app',
    migration: 'consent-needed',
    notice: 'other-daemon',
    readOnly: true,
    otherService: { pid: 4242 },
  }
  await renderHome()
  expect(container.querySelector('.start-composer [role=status]')?.textContent).toBe(
    'Another Phosphor service runs this computer’s lanes. See Settings → Advanced.',
  )
})
