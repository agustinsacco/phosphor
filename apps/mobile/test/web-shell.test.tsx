import { act } from 'react'
import { createRoot } from 'test-renderer'
import { decodeNativeMessage } from '@phosphor/shared/mobile-bridge'
import { WebShell } from '../src/shell/WebShell'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

type ViewProps = {
  onRealmMessage(event: { nativeEvent: { text: string } }): void
  onRealmState(event: { nativeEvent: { state: string } }): void
}
const mockViews: ViewProps[] = []
const mockSent: string[] = []
jest.mock('expo-status-bar', () => ({ StatusBar: () => null }))
jest.mock('expo-crypto', () => ({ randomUUID: () => 'test-share' }))
jest.mock('expo', () => {
  const { forwardRef, useImperativeHandle } = jest.requireActual('react')
  return {
    requireNativeModule: () => ({ clearStorage: async () => {} }),
    requireNativeView: () =>
      forwardRef(function CapturedView(props: ViewProps, ref: unknown) {
        mockViews.push(props)
        useImperativeHandle(ref, () => ({ send: async (text: string) => !!mockSent.push(text) }))
        return null
      }),
  }
})
// An unconfigured build: no account, so the broker answers with the configuration error.
jest.mock('../src/native', () => ({
  createNativeRuntime: () => ({ configured: false }),
  listenForAttentionTaps: () => () => {},
}))
jest.mock('expo-system-ui', () => ({ setBackgroundColorAsync: async () => {} }))
jest.mock('expo-sharing', () => ({ isAvailableAsync: jest.fn(), shareAsync: jest.fn() }))
jest.mock('expo-file-system', () => ({
  Paths: { document: 'file:///documents/' },
  Directory: class {
    create() {}
  },
  File: class {
    exists = false
    textSync = () => ''
    write = async () => {}
  },
}))

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 20)))
const sent = (index: number) => {
  const decoded = decodeNativeMessage(mockSent[index] ?? '')
  return decoded.ok ? decoded.message : null
}

let root: ReturnType<typeof createRoot> | undefined
afterEach(async () => {
  // Unmounting disposes the broker: its directory poll and reconcile clock stop.
  await act(async () => root?.unmount())
  root = undefined
  mockViews.length = 0
  mockSent.length = 0
})

it('mounts the realm over the composed broker, which answers its ready and its calls', async () => {
  root = createRoot()
  await act(async () => root!.render(<WebShell />))
  const view = mockViews.at(-1)!
  await act(async () => view.onRealmState({ nativeEvent: { state: 'loading' } }))
  const ready = { v: 1, document: 'doc-1', epoch: 0, seq: 1, type: 'ready' }
  await act(async () => view.onRealmMessage({ nativeEvent: { text: JSON.stringify(ready) } }))
  await settle()
  const reply = sent(0)
  expect(reply).toMatchObject({
    document: 'doc-1',
    type: 'result',
    replyTo: 1,
    status: 'ok',
    value: { platform: expect.stringMatching(/^(darwin|linux)$/) },
  })
  const epoch = reply?.epoch
  const invoke = {
    v: 1,
    document: 'doc-1',
    epoch,
    seq: 2,
    type: 'invoke',
    channel: 'account:get',
    args: [],
  }
  await act(async () => view.onRealmMessage({ nativeEvent: { text: JSON.stringify(invoke) } }))
  await settle()
  expect(sent(1)).toMatchObject({
    replyTo: 2,
    status: 'ok',
    value: { account: { status: 'signed-out', error: expect.stringMatching(/configuration/) } },
  })
})
