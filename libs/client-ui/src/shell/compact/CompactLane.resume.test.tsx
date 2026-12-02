// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { MOCK_HOST_ID, mockRemoteHosts, mockRemoteInfo } from '@/dev/mockRemoteLanes'
import { useMachinesStore } from '@/stores/machines'
import { useRemoteLanesStore } from '@/stores/remoteLanes'
import { useSessionsStore } from '@/stores/sessions'
import { CompactLane } from './CompactLane'

vi.mock('@/features/chat/ChatView', () => ({
  ChatView: () => <div data-testid="chat">transcript</div>,
}))
vi.mock('@/stores/remoteLanes', async (original) => ({
  ...(await original<object>()),
  openRemoteLane: vi.fn(async () => true),
}))

const laneId = mockRemoteInfo.laneId!
const host = mockRemoteHosts[MOCK_HOST_ID]!
let root: Root | undefined
afterEach(() => {
  act(() => root?.unmount())
  document.body.innerHTML = ''
  useRemoteLanesStore.setState({ hosts: {}, snapshotStatus: 'idle', filter: 'local' })
  useMachinesStore.setState({ machines: [], directoryLoaded: false })
})

/** The lane, routed, with the Host snapshot and the machine directory as given. */
async function render(hosts: typeof mockRemoteHosts, directory: { id: string }[] | null) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  useMachinesStore.setState({
    machines: (directory ?? []).map((m) => ({ ...m, label: 'Studio' })) as never,
    directoryLoaded: directory !== null,
  })
  useRemoteLanesStore.setState({ hosts, snapshotStatus: 'ready', filter: MOCK_HOST_ID })
  const el = document.createElement('div')
  document.body.append(el)
  root = createRoot(el)
  await act(async () =>
    root!.render(
      <CompactLane
        location={{ to: 'lane', lane: { hostId: MOCK_HOST_ID, laneId }, pane: 'chat' }}
        navigate={() => {}}
      />,
    ),
  )
  return el
}

it('waits for a Host the directory lists but the snapshot does not have yet', async () => {
  const el = await render({}, [{ id: MOCK_HOST_ID }])
  expect(el.textContent).not.toContain('unavailable')
  expect(el.querySelector('[role="status"][aria-busy="true"] h1')?.textContent).toBe(
    'Connecting to Studio…',
  )
})

it('waits while the directory has not been read', async () => {
  const el = await render({}, null)
  expect(el.textContent).not.toContain('unavailable')
  expect(el.querySelector('[aria-busy="true"]')).not.toBeNull()
})

it('says unavailable once a completed read has no such machine, or no such lane', async () => {
  expect((await render({}, [])).textContent).toContain('This Host or lane is unavailable.')
  act(() => root?.unmount())
  const listed = { [MOCK_HOST_ID]: { ...host, state: 'ready' as const, lanes: [] } }
  expect((await render(listed, [{ id: MOCK_HOST_ID }])).textContent).toContain(
    'This Host or lane is unavailable.',
  )
})
