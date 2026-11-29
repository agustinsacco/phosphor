import { act } from 'react'
import { createRoot } from 'test-renderer'
import type { NativeToRealm, RealmToNative } from '@phosphor/shared/mobile-bridge'
import { RealmShell } from '../src/shell/RealmShell'
import type { Broker, RealmEndpoint } from '../src/shell/realm-types'

type ViewProps = {
  onRealmMessage(event: { nativeEvent: { text: string } }): void
  onRealmState(event: { nativeEvent: { state: string } }): void
}
const mockViews: ViewProps[] = []
const mockSent: string[] = []
jest.mock('expo', () => {
  const { forwardRef, useImperativeHandle } = jest.requireActual('react')
  return {
    requireNativeView: () =>
      forwardRef(function CapturedView(props: ViewProps, ref: unknown) {
        mockViews.push(props)
        useImperativeHandle(ref, () => ({ send: async (text: string) => !!mockSent.push(text) }))
        return null
      }),
  }
})

const ready = { v: 1, document: 'doc-1', epoch: 0, seq: 1, type: 'ready' } as const
const result: NativeToRealm = {
  v: 1,
  document: 'doc-1',
  epoch: 1,
  seq: 1,
  type: 'result',
  replyTo: 1,
  status: 'ok',
  value: null,
}

function fakeBroker() {
  const endpoints: RealmEndpoint[] = []
  const received: RealmToNative[] = []
  const disconnects = jest.fn()
  const broker: Broker = {
    connect(endpoint) {
      endpoints.push(endpoint)
      endpoint.onMessage((message) => received.push(message))
      return disconnects
    },
  }
  return { broker, endpoints, received, disconnects }
}

type Root = ReturnType<typeof createRoot>
const byRole = (root: Root, role: string) =>
  root.container.queryAll((node) => node.props.accessibilityRole === role)[0]!
const text = (root: Root, role: string) =>
  byRole(root, role)
    .queryAll(() => true)
    .flatMap((node) => node.children)
    .filter((child): child is string => typeof child === 'string')
    .concat(byRole(root, role).children.filter((c): c is string => typeof c === 'string'))
    .join('')

async function mount(broker: Broker) {
  const root = createRoot()
  await act(async () => root.render(<RealmShell broker={broker} />))
  return root
}

afterEach(() => {
  mockViews.length = 0
  mockSent.length = 0
})

it('connects the realm view to the broker: decoded messages in, serialized messages out', async () => {
  const fake = fakeBroker()
  const root = await mount(fake.broker)
  mockViews.at(-1)!.onRealmMessage({ nativeEvent: { text: JSON.stringify(ready) } })
  expect(fake.received).toEqual([ready])
  await act(async () => fake.endpoints[0]!.send(result))
  expect(mockSent).toEqual([JSON.stringify(result)])
  // A malformed message never reaches the broker.
  mockViews.at(-1)!.onRealmMessage({ nativeEvent: { text: '{"v":1' } })
  expect(fake.received).toHaveLength(1)
  await act(async () => root.unmount())
  expect(fake.disconnects).toHaveBeenCalledTimes(1)
})

it('a terminated realm disconnects its document and Reload connects a new one', async () => {
  const fake = fakeBroker()
  const root = await mount(fake.broker)
  await act(async () => mockViews.at(-1)!.onRealmState({ nativeEvent: { state: 'terminated' } }))
  expect(fake.disconnects).toHaveBeenCalledTimes(1)
  expect(text(root, 'alert')).toMatch(/stopped/)
  await act(async () => byRole(root, 'button').props.onClick({}))
  expect(fake.endpoints).toHaveLength(2)
  await act(async () => root.unmount())
})

it('a newer bridge version shows the update message instead of the realm', async () => {
  const fake = fakeBroker()
  const root = await mount(fake.broker)
  const newer = JSON.stringify({ ...ready, v: 2 })
  await act(async () => mockViews.at(-1)!.onRealmMessage({ nativeEvent: { text: newer } }))
  expect(text(root, 'alert')).toMatch(/Update/)
  expect(fake.received).toEqual([])
  await act(async () => root.unmount())
})
