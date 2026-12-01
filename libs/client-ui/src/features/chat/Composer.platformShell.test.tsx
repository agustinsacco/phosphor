// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { hostResourceKey } from '@shared/remote-host'
import type { RpcCommand } from '@shared/rpc'
import { hostLaneSession, mockRemoteInfo, MOCK_HOST_ID } from '@/dev/mockRemoteLanes'
import { installMockPhosphor } from '@/dev/mockPhosphor'
import {
  COMPACT_PLATFORM,
  EXPO_PLATFORM,
  EXPO_WIDE_PLATFORM,
  PlatformProvider,
  type Platform,
} from '@/platform/Platform'
import { useChatStore } from '@/stores/chat'
import { useSessionsStore } from '@/stores/sessions'
import { useDraftsStore } from '@/stores/drafts'
import { useRemoteLanesStore } from '@/stores/remoteLanes'
import { Composer } from './Composer'

/* A `!command` is a shell: a platform without `terminal` refuses it and keeps the draft. */

const id = mockRemoteInfo.sessionId
const hostKey = hostResourceKey(
  { kind: 'remote', hostId: MOCK_HOST_ID },
  'session',
  mockRemoteInfo.laneId ?? '',
)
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
  useDraftsStore.setState({ drafts: { [hostKey]: { text: '!ls', attachments: [] } } })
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

async function enter(platform: Platform): Promise<RpcCommand[]> {
  const pi = vi.spyOn(window.phosphor, 'piCommand')
  await act(async () =>
    root.render(
      <PlatformProvider value={platform}>
        <Composer sessionId={id} workspacePath={mockRemoteInfo.workspacePath} />
      </PlatformProvider>,
    ),
  )
  await act(async () =>
    container
      .querySelector('textarea')
      ?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })),
  )
  return pi.mock.calls.map(([, command]) => command as RpcCommand)
}

it.each([
  ['EXPO_PLATFORM', EXPO_PLATFORM],
  ['EXPO_WIDE_PLATFORM', EXPO_WIDE_PLATFORM],
])('%s refuses a !command before clearing the draft', async (_, platform) => {
  const commands = await enter(platform)
  expect(commands.filter((c) => c.type === 'bash' || c.type === 'prompt')).toEqual([])
  expect(useDraftsStore.getState().drafts[hostKey]?.text).toBe('!ls')
  expect(container.querySelector('[role="alert"]')?.textContent).toBe(
    'Shell commands are not available here.',
  )
})

it('the browser runs a !command through RPC bash', async () => {
  const commands = await enter(COMPACT_PLATFORM)
  expect(commands.filter((c) => c.type === 'bash')).toEqual([
    { type: 'bash', command: 'ls', excludeFromContext: false },
  ])
})
