// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { MenuGesture } from './menuGesture'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  Reflect.deleteProperty(navigator, 'vibrate')
})

/** A touch hold on `trigger` until the menu opens. */
function longPress(gesture: MenuGesture, trigger: HTMLElement) {
  gesture.onPointerDown({
    pointerType: 'touch',
    clientX: 10,
    clientY: 20,
    currentTarget: trigger,
  } as unknown as React.PointerEvent<HTMLElement>)
  vi.advanceTimersByTime(600)
}

it("a long-press ticks the client's device haptic instead of the Vibration API", () => {
  vi.useFakeTimers()
  const vibrate = vi.fn()
  Object.defineProperty(navigator, 'vibrate', { value: vibrate, configurable: true })
  const haptic = vi.fn()
  vi.stubGlobal('phosphor', { device: { save: vi.fn(), haptic } })
  const open = vi.fn()
  const gesture = new MenuGesture(() => false, open)
  longPress(gesture, document.createElement('div'))
  expect(open).toHaveBeenCalledOnce()
  expect(haptic).toHaveBeenCalledWith('selection')
  expect(vibrate).not.toHaveBeenCalled()
  gesture.dispose()
})

it('without a device port the Vibration API ticks, as before', () => {
  vi.useFakeTimers()
  const vibrate = vi.fn()
  Object.defineProperty(navigator, 'vibrate', { value: vibrate, configurable: true })
  vi.stubGlobal('phosphor', {})
  const gesture = new MenuGesture(() => false, vi.fn())
  longPress(gesture, document.createElement('div'))
  expect(vibrate).toHaveBeenCalledWith(10)
  gesture.dispose()
})
