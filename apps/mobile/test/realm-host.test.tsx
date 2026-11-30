import { act } from 'react'
import { BackHandler, Platform } from 'react-native'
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

describe('Android Back across a lifecycle fence', () => {
  const request = { v: 1, document: 'doc-1', epoch: 3, seq: 5, type: 'back' } as const
  const reply = (epoch: number, handled: boolean) =>
    JSON.stringify({
      v: 1,
      document: 'doc-1',
      epoch,
      seq: 2,
      type: 'back.result',
      replyTo: 5,
      handled,
    })

  /** Mounts on Android, presses Back, then delivers the realm's reply; returns what followed. */
  async function backThenReply(text: string, admitted: (epoch: number) => boolean) {
    jest.useFakeTimers()
    jest.replaceProperty(Platform, 'OS', 'android')
    let press: (() => boolean) | undefined
    jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, handler) => {
      press = handler as () => boolean
      return { remove: () => {} }
    })
    const exitApp = jest.spyOn(BackHandler, 'exitApp').mockImplementation(() => {})
    const onState = jest.fn()
    const root = createRoot()
    await act(async () => {
      root.render(
        <RealmHost
          onMessage={(message) => admitted(message.epoch)}
          onWireError={jest.fn()}
          onState={onState}
          onBackRequest={() => request}
        />,
      )
    })
    try {
      expect(press?.()).toBe(true)
      const view = mockCapture.mock.lastCall![0] as {
        onRealmMessage(event: { nativeEvent: { text: string } }): void
      }
      await act(async () => view.onRealmMessage({ nativeEvent: { text } }))
      await act(async () => {
        jest.advanceTimersByTime(1500)
      })
      return { stalled: onState.mock.calls.some(([state]) => state === 'stalled'), exitApp }
    } finally {
      await act(async () => {
        root.unmount()
      })
      jest.useRealTimers()
      jest.restoreAllMocks()
    }
  }

  it('a reply the broker refuses at the old epoch cancels the Back: no exit, no stall', async () => {
    const { stalled, exitApp } = await backThenReply(reply(3, false), (epoch) => epoch === 4)
    expect(stalled).toBe(false)
    expect(exitApp).not.toHaveBeenCalled()
  })

  it('a reply at the new epoch cancels the Back: no exit, no stall', async () => {
    const { stalled, exitApp } = await backThenReply(reply(4, false), (epoch) => epoch === 4)
    expect(stalled).toBe(false)
    expect(exitApp).not.toHaveBeenCalled()
  })

  it('an admitted reply at the request’s epoch that the page did not handle still exits', async () => {
    const { stalled, exitApp } = await backThenReply(reply(3, false), (epoch) => epoch === 3)
    expect(stalled).toBe(false)
    expect(exitApp).toHaveBeenCalledTimes(1)
  })
})
