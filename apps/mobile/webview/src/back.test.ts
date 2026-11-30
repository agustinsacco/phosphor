// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { realmBack } from './back'

function page(path: string, canGoBack: boolean) {
  return {
    history: { length: 1, back: vi.fn(), replaceState: vi.fn() } as unknown as History,
    location: { pathname: path } as Location,
    dispatchEvent: vi.fn(() => true),
    navigation: { canGoBack },
  }
}

it('closes the top layer first and goes nowhere else', () => {
  const p = page('/lanes', true)
  expect(realmBack(() => true, p)).toBe(true)
  expect(p.history.back).not.toHaveBeenCalled()
})

it('goes back in history when nothing is open', () => {
  const p = page('/lanes/h/l', true)
  expect(realmBack(() => false, p)).toBe(true)
  expect(p.history.back).toHaveBeenCalledOnce()
})

it('a deep-linked first document lands on Home, and Home leaves the app', () => {
  const deep = page('/lanes/h/l', false)
  expect(realmBack(() => false, deep)).toBe(true)
  expect(deep.history.replaceState).toHaveBeenCalledWith(null, '', '/')
  expect(deep.dispatchEvent).toHaveBeenCalledOnce()
  expect(realmBack(() => false, page('/', false))).toBe(false)
})
