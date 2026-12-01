import { act } from 'react'
import { BackHandler, Platform } from 'react-native'
import { createRoot } from 'test-renderer'
import type { NativeToRealm, RealmToNative } from '@phosphor/shared/mobile-bridge'
import type { RealmEndpoint } from '../src/bridge/broker'
import { RealmShell, type RealmBroker } from '../src/shell/RealmShell'

type ViewProps = {
  onRealmMessage(event: { nativeEvent: { text: string } }): void
  onRealmState(event: { nativeEvent: { state: string } }): void
}
const mockViews: ViewProps[] = []
const mockSent: string[] = []
const mockMounted = { count: 0 }
const mockDelivers = { value: true }
const mockClear = jest.fn<Promise<void>, []>(async () => {})
jest.mock('expo-status-bar', () => ({ StatusBar: () => null }))
jest.mock('expo-system-ui', () => ({ setBackgroundColorAsync: async () => {} }))
jest.mock('expo', () => {
  const { forwardRef, useEffect, useImperativeHandle } = jest.requireActual('react')
  return {
    requireNativeModule: () => ({ clearStorage: () => mockClear() }),
    requireNativeView: () =>
      forwardRef(function CapturedView(props: ViewProps, ref: unknown) {
        mockViews.push(props)
        useEffect(() => {
          mockMounted.count++
          return () => {
            mockMounted.count--
          }
        }, [])
        useImperativeHandle(ref, () => ({
          send: async (text: string) => mockDelivers.value && !!mockSent.push(text),
        }))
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
const backRequest = { v: 1, document: 'doc-1', epoch: 1, seq: 2, type: 'back' } as const
const backResult = (handled: boolean) =>
  JSON.stringify({ ...backRequest, seq: 3, type: 'back.result', replyTo: 2, handled })

function fakeBroker() {
  const endpoints: RealmEndpoint[] = []
  const received: RealmToNative[] = []
  const disconnects = jest.fn()
  const admit = { value: true }
  const broker: RealmBroker = {
    connect(endpoint) {
      endpoints.push(endpoint)
      endpoint.onMessage((message) => {
        received.push(message)
        return admit.value
      })
      return disconnects
    },
    backRequest: () => backRequest,
  }
  return { broker, endpoints, received, disconnects, admit }
}

type Root = ReturnType<typeof createRoot>
const byRole = (root: Root, role: string) =>
  root.container.queryAll((node) => node.props.accessibilityRole === role)[0]
const text = (root: Root, role: string) =>
  byRole(root, role)!
    .queryAll(() => true)
    .flatMap((node) => node.children)
    .filter((child): child is string => typeof child === 'string')
    .concat(byRole(root, role)!.children.filter((c): c is string => typeof c === 'string'))
    .join('')

async function mount(broker: RealmBroker) {
  const root = createRoot()
  await act(async () => root.render(<RealmShell broker={broker} />))
  return root
}

afterEach(() => {
  mockViews.length = 0
  mockSent.length = 0
  mockDelivers.value = true
  mockClear.mockReset().mockImplementation(async () => {})
  jest.restoreAllMocks()
})

it('connects the realm view to the broker: decoded messages in, serialized messages out', async () => {
  const fake = fakeBroker()
  const root = await mount(fake.broker)
  mockViews.at(-1)!.onRealmMessage({ nativeEvent: { text: JSON.stringify(ready) } })
  expect(fake.received).toEqual([ready])
  await act(async () => fake.endpoints[0]!.send(result))
  expect(mockSent).toEqual([JSON.stringify(result)])
  // The broker's own serialization crosses untouched: no second encode.
  await act(async () => fake.endpoints[0]!.post!('{"pre":"serialized"}'))
  expect(mockSent.at(-1)).toBe('{"pre":"serialized"}')
  // A malformed message never reaches the broker.
  mockViews.at(-1)!.onRealmMessage({ nativeEvent: { text: '{"v":1' } })
  expect(fake.received).toHaveLength(1)
  await act(async () => root.unmount())
  expect(fake.disconnects).toHaveBeenCalledTimes(1)
})

it('only a Back reply the broker admits can leave the app', async () => {
  jest.replaceProperty(Platform, 'OS', 'android')
  const listeners: (() => boolean)[] = []
  jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_, listener) => {
    listeners.push(listener as () => boolean)
    return { remove: () => {} }
  })
  const exit = jest.spyOn(BackHandler, 'exitApp').mockImplementation(() => {})
  const fake = fakeBroker()
  const root = await mount(fake.broker)
  expect(listeners.at(-1)!()).toBe(true)
  expect(mockSent).toEqual([JSON.stringify(backRequest)])
  fake.admit.value = false
  mockViews.at(-1)!.onRealmMessage({ nativeEvent: { text: backResult(false) } })
  expect(exit).not.toHaveBeenCalled()
  fake.admit.value = true
  mockViews.at(-1)!.onRealmMessage({ nativeEvent: { text: backResult(false) } })
  expect(exit).toHaveBeenCalledTimes(1)
  await act(async () => root.unmount())
})

it('a native document start reaches the broker, once per load and only for the current view', async () => {
  const fake = fakeBroker()
  const root = await mount(fake.broker)
  const starts = jest.fn()
  fake.endpoints[0]!.onDocumentStart(starts)
  await act(async () => mockViews.at(-1)!.onRealmState({ nativeEvent: { state: 'loading' } }))
  expect(starts).toHaveBeenCalledTimes(1)
  // A load start is not a failure: the same document stays connected.
  expect(fake.disconnects).not.toHaveBeenCalled()
  await act(async () => mockViews.at(-1)!.onRealmState({ nativeEvent: { state: 'loading' } }))
  expect(starts).toHaveBeenCalledTimes(2)
  await act(async () => root.unmount())
})

it('a terminated realm disconnects its document and Reload connects a new one', async () => {
  const fake = fakeBroker()
  const root = await mount(fake.broker)
  await act(async () => mockViews.at(-1)!.onRealmState({ nativeEvent: { state: 'terminated' } }))
  expect(fake.disconnects).toHaveBeenCalledTimes(1)
  expect(text(root, 'alert')).toMatch(/stopped/)
  await act(async () => byRole(root, 'button')!.props.onClick({}))
  expect(fake.endpoints).toHaveLength(2)
  // The old document's endpoint never reaches the new view.
  await act(async () => fake.endpoints[0]!.send(result))
  await act(async () => fake.endpoints[0]!.post!('{}'))
  expect(mockSent).toEqual([])
  await act(async () => root.unmount())
})

it('a message the view cannot deliver stops the document', async () => {
  const fake = fakeBroker()
  const root = await mount(fake.broker)
  mockDelivers.value = false
  await act(async () => fake.endpoints[0]!.send(result))
  expect(text(root, 'alert')).toMatch(/stopped/)
  expect(fake.disconnects).toHaveBeenCalledTimes(1)
  await act(async () => root.unmount())
})

it('an owner change clears the native store with no view mounted, then reload opens a new document', async () => {
  const fake = fakeBroker()
  const root = await mount(fake.broker)
  let mountedDuringClear = -1
  mockClear.mockImplementation(async () => {
    mountedDuringClear = mockMounted.count
  })
  // The shell commits the unmount before it clears, so the clear settles after act flushes.
  let clearing: Promise<void> | undefined
  await act(async () => {
    clearing = fake.endpoints[0]!.clearStorage!()
  })
  await act(async () => clearing)
  expect(mockClear).toHaveBeenCalledTimes(1)
  expect(mountedDuringClear).toBe(0)
  await act(async () => fake.endpoints[0]!.reload!())
  expect(mockMounted.count).toBe(1)
  expect(fake.endpoints).toHaveLength(2)
  await act(async () => root.unmount())
})

it('a failed clear fails closed: no new document opens in this process', async () => {
  const fake = fakeBroker()
  const root = await mount(fake.broker)
  mockClear.mockRejectedValue(new Error('store busy'))
  let refused: unknown
  let clearing: Promise<unknown> | undefined
  await act(async () => {
    clearing = fake.endpoints[0]!.clearStorage!().catch((error: unknown) => (refused = error))
  })
  await act(async () => clearing)
  expect(refused).toBeInstanceOf(Error)
  await act(async () => fake.endpoints[0]!.reload!())
  expect(mockMounted.count).toBe(0)
  expect(fake.endpoints).toHaveLength(1)
  expect(text(root, 'alert')).toMatch(/close Phosphor/i)
  expect(byRole(root, 'button')).toBeUndefined()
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
