// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { leaveInsetsToNative } from './insets'
import { nativeRelay } from './relay'

const android = {
  PhosphorRealm: { postMessage() {}, addEventListener() {}, removeEventListener() {} },
} as unknown as Window
const ios = {
  webkit: { messageHandlers: { PhosphorRealm: { postMessage() {} } } },
  addEventListener() {},
  removeEventListener() {},
} as unknown as Window

it('knows which native view pads the system insets: Android’s does, iOS’s does not', () => {
  expect(nativeRelay(android)?.nativeInsets).toBe(true)
  expect(nativeRelay(ios)?.nativeInsets).toBe(false)
})

it('zeroes every --px-safe-* token, so the page adds no inset of its own', () => {
  const root = document.createElement('html')
  leaveInsetsToNative(root)
  expect(
    ['top', 'right', 'bottom', 'left'].map((side) =>
      root.style.getPropertyValue(`--px-safe-${side}`),
    ),
  ).toEqual(['0px', '0px', '0px', '0px'])
})
