import { act } from 'react'
import { createRoot } from 'test-renderer'
import MobileApp from '../src/ui/MobileApp'
import type { NativeAccountState } from '../src/native/account'
import * as Notifications from 'expo-notifications'

jest.mock('../src/native', () => ({
  createNativeRuntime: () => ({ configured: true, runtime: mockRuntime, dispose: jest.fn() }),
  ...jest.requireActual('../src/native/onboarding/useNativeAccount'),
  ...jest.requireActual('../src/native/onboarding/SignInScreen'),
  ...jest.requireActual('../src/native/expo-push-ports'),
}))
jest.mock('../src/app-client/session', () => ({ openSession: () => mockSession }))
jest.mock('expo-notifications', () => ({
  DEFAULT_ACTION_IDENTIFIER: 'tap',
  getLastNotificationResponse: jest.fn(),
  clearLastNotificationResponse: jest.fn(),
  setNotificationHandler: jest.fn(),
  addNotificationResponseReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
}))
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: 'View',
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}))
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
let state: NativeAccountState
const subscribers = new Set<() => void>()
function account(next: NativeAccountState) {
  state = next
  for (const notify of subscribers) notify()
}
const signedIn = (id: string): NativeAccountState => ({
  status: 'signed-in',
  user: { id, name: id, login: id },
  sessionId: id,
  remembered: true,
})
const mockRuntime = {
  account: {
    restore: jest.fn(),
    state: () => state,
    session: () => ({ clientId: 'phone' }),
    subscribe: (fn: () => void) => {
      subscribers.add(fn)
      return () => subscribers.delete(fn)
    },
  },
  scope: () => {
    const at = state
    return { current: () => at === state && at.status === 'signed-in' }
  },
  config: { nativePush: true },
  identity: { randomUUID: jest.fn() },
  activitySupported: () => false,
  laneActivity: { show: jest.fn(), end: jest.fn() },
}
const approvals = { list: jest.fn(async () => []), decide: jest.fn() }
const host = {
  id: 'enrolled',
  label: 'My Host',
  view: { state: 'ready', capabilities: ['sessions.read'], ops: true, lanes: [], repositories: [] },
}
const snapshot = { hosts: [host], attention: [] }
const client = {
  getSnapshot: () => snapshot,
  subscribe: () => () => {},
  selectLane: jest.fn(),
  resources: { approvals },
}
const directory = {
  client,
  clientId: 'phone',
  refreshRevision: 1,
  enrollmentRevision: 1,
  message: 'Verified',
}
const mockSession = {
  snapshot: () => directory,
  subscribe: () => () => {},
  active: () => true,
  dispose: jest.fn(),
}
const data = { v: 1, kind: 'needs-input', ref: 'A'.repeat(22) }
function response(body: unknown) {
  return {
    actionIdentifier: 'tap',
    notification: { request: { content: { data: body } } },
  } as Notifications.NotificationResponse
}
function warm(body: unknown) {
  const [listen] = jest.mocked(Notifications.addNotificationResponseReceivedListener).mock.lastCall!
  listen(response(body))
}
function entry() {
  const root = createRoot()
  return {
    mount: () => act(async () => root.render(<MobileApp />)),
    stop: () => act(async () => root.unmount()),
    inbox: () =>
      root.container.queryAll(() => true).some((n) => n.children.includes('Notification inbox')),
  }
}
beforeEach(() => {
  state = { status: 'restoring' }
  jest.clearAllMocks()
  jest.mocked(Notifications.getLastNotificationResponse).mockReturnValue(response(data))
})
test('cold and warm default attention taps open only Inbox and read pending items from the current Host', async () => {
  const e = entry()
  try {
    await e.mount()
    expect(approvals.list).not.toHaveBeenCalled()
    await act(async () => account(signedIn('first')))
    expect(e.inbox()).toBe(true)
    expect(approvals.list).toHaveBeenCalledWith('enrolled')
    approvals.list.mockClear()
    await act(async () => warm({ ...data, laneId: 'not-a-target' }))
    expect(approvals.list).not.toHaveBeenCalled()
    await act(async () => warm(data))
    expect(approvals.list).toHaveBeenCalledWith('enrolled')
    expect(client.selectLane).not.toHaveBeenCalled()
    expect(approvals.decide).not.toHaveBeenCalled()
    await act(async () => account(signedIn('second')))
    expect(e.inbox()).toBe(false)
  } finally {
    await e.stop()
  }
})
test('an expired launch session and a tap while signed out never redirect a later login', async () => {
  const e = entry()
  try {
    await e.mount()
    await act(async () => account({ status: 'signed-out' }))
    await act(async () => warm(data))
    await act(async () => account(signedIn('second')))
    expect(e.inbox()).toBe(false)
    await act(async () => warm({ kind: 'approve', ref: data.ref }))
    expect(e.inbox()).toBe(false)
    expect(approvals.decide).not.toHaveBeenCalled()
  } finally {
    await e.stop()
  }
})
