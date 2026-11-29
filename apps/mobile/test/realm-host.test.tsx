import { act } from 'react'
import { createRoot } from 'test-renderer'
import { RealmHost } from '../src/bridge/RealmHost'

const mockCapture = jest.fn()
jest.mock('expo', () => ({
  requireNativeView: () =>
    function CapturedView(props: unknown) {
      mockCapture(props)
      return null
    },
}))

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
