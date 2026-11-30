import { act } from 'react'
import { createRoot } from 'test-renderer'
import { clearRealmStorage, RealmHost, type RealmHostHandle } from '../src/bridge/RealmHost'

const mockCapture = jest.fn()
const mockNativeSend = jest.fn(async (_text: string) => true)
const mockNativeClear = jest.fn(async () => {})
jest.mock('expo', () => {
  const { forwardRef, useImperativeHandle } = jest.requireActual('react')
  return {
    requireNativeModule: () => ({ clearStorage: mockNativeClear }),
    requireNativeView: () =>
      forwardRef(function CapturedView(props: unknown, ref: unknown) {
        mockCapture(props)
        useImperativeHandle(ref, () => ({ send: mockNativeSend }))
        return null
      }),
  }
})

it('reports the native over-limit signal without passing a payload to the broker', async () => {
  const root = createRoot()
  const onMessage = jest.fn(() => true)
  const onWireError = jest.fn()
  await act(async () => {
    root.render(
      <RealmHost
        onMessage={onMessage}
        onWireError={onWireError}
        onState={jest.fn()}
        onBackRequest={() => undefined}
      />,
    )
  })
  try {
    const view = mockCapture.mock.lastCall![0] as {
      onRealmMessage(event: { nativeEvent: { tooLarge: true } }): void
    }
    view.onRealmMessage({ nativeEvent: { tooLarge: true } })
    expect(onWireError).toHaveBeenCalledWith('too-large')
    expect(onMessage).not.toHaveBeenCalled()
  } finally {
    await act(async () => {
      root.unmount()
    })
  }
})

it('posts pre-serialized text untouched and clears the native store through the module', async () => {
  const root = createRoot()
  const handle = { current: null as RealmHostHandle | null }
  await act(async () => {
    root.render(
      <RealmHost
        ref={(value) => {
          handle.current = value
        }}
        onMessage={() => true}
        onWireError={jest.fn()}
        onState={jest.fn()}
        onBackRequest={() => undefined}
      />,
    )
  })
  try {
    await expect(handle.current!.post('{"seq":2}')).resolves.toBe(true)
    expect(mockNativeSend).toHaveBeenCalledWith('{"seq":2}')
    await clearRealmStorage()
    expect(mockNativeClear).toHaveBeenCalledTimes(1)
  } finally {
    await act(async () => {
      root.unmount()
    })
  }
})
