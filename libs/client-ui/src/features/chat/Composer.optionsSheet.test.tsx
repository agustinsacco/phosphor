// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { hostLaneSession, mockRemoteInfo } from '@/dev/mockRemoteLanes'
import { installMockPhosphor } from '@/dev/mockPhosphor'
import { COMPACT_PLATFORM, DESKTOP_PLATFORM, PlatformProvider } from '@/platform/Platform'
import { useChatStore } from '@/stores/chat'
import { useSessionsStore } from '@/stores/sessions'
import { useDraftsStore } from '@/stores/drafts'
import { useRemoteLanesStore } from '@/stores/remoteLanes'
import { Composer, type ComposerChrome } from './Composer'

/* The phone's composer is one card with one row; its secondary controls live in one sheet. */

const id = mockRemoteInfo.sessionId
let root: Root
let container: HTMLDivElement

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  window.matchMedia = vi
    .fn()
    .mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })
  Element.prototype.scrollIntoView = vi.fn()
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  installMockPhosphor()
  useChatStore.setState({ sessions: {} })
  useChatStore.getState().ensure(id)
  const { hosts, live } = hostLaneSession({ activity: 'idle', self: true })
  useRemoteLanesStore.setState({ hosts })
  useSessionsStore.setState({ live })
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  useDraftsStore.setState({ drafts: {} })
  useSessionsStore.setState({ live: {} })
  useRemoteLanesStore.setState({ hosts: {} })
})

async function render(chrome?: ComposerChrome) {
  await act(async () =>
    root.render(
      <PlatformProvider value={chrome === 'sheet' ? COMPACT_PLATFORM : DESKTOP_PLATFORM}>
        <Composer sessionId={id} workspacePath={mockRemoteInfo.workspacePath} chrome={chrome} />
      </PlatformProvider>,
    ),
  )
}
const toolbar = () => container.querySelector('[data-testid="composer-toolbar"]')!
const labels = (root: ParentNode) =>
  [...root.querySelectorAll('button')].map((b) => b.getAttribute('aria-label') ?? b.textContent)
const dialog = () => document.querySelector('[role="dialog"][aria-label="Composer options"]')

it('keeps the strips by default: Swarm and Continue on the row, readouts under the box', async () => {
  await render()
  expect(labels(toolbar())).toEqual(expect.arrayContaining(['Continue', 'Send message']))
  expect(toolbar().textContent).toContain('Swarm')
  expect(labels(toolbar())).not.toContain('Composer options')
  expect(container.querySelector('[data-testid="context-readout"]')).not.toBeNull()
  expect(container.querySelector('[data-testid="context-sources"]')).not.toBeNull()
})

it('in a sheet, the row is attach, options and a round send; the readouts are in the sheet', async () => {
  await render('sheet')
  expect(labels(toolbar())).not.toContain('Continue')
  expect(toolbar().textContent).not.toContain('Swarm')
  expect(container.querySelector('[data-testid="context-readout"]')).toBeNull()
  expect(container.querySelector('[data-testid="context-sources"]')).toBeNull()
  expect(container.querySelector('.composer-status')).toBeNull()
  const send = toolbar().querySelector('button[aria-label="Send message"]')!
  expect(send.classList).toContain('composer-round-button')

  const options = toolbar().querySelector<HTMLButtonElement>('[aria-label="Composer options"]')!
  expect(options.getAttribute('aria-expanded')).toBe('false')
  await act(async () => options.click())
  const sheet = dialog()!
  expect(options.getAttribute('aria-expanded')).toBe('true')
  expect(sheet.querySelector('[data-testid="context-readout"]')).not.toBeNull()
  expect(sheet.querySelector('[data-testid="context-sources"]')).not.toBeNull()
  expect(labels(sheet)).toContain('Continue')
  expect(sheet.textContent).toContain('Swarm')
  expect(
    [...sheet.querySelectorAll('.composer-options-label')].map((label) => label.textContent),
  ).toEqual(['Model', 'Delegation', 'Context', 'Instructions', 'Continue'])

  await act(async () =>
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })),
  )
  expect(dialog()).toBeNull()
})

it('a draft starting with ! still explains itself under a sheet composer', async () => {
  await render('sheet')
  const field = container.querySelector('textarea')!
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
    setter.call(field, '!ls')
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
  expect(container.querySelector('.composer-status')?.textContent).toContain('runs in the Host')
})
