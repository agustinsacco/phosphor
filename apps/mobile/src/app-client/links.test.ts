import { expect, it, vi } from 'vitest'
import { bindNavigationLinks } from './links'
const url =
  'phosphor://hosts/2a234c4b-0c48-4218-ac73-a824902bff71/lanes/443d927b-de23-414c-a7cb-deaf361eddbd'
function setup(status = 'restoring') {
  const cold = Promise.withResolvers<string | null>(),
    open = vi.fn()
  let phase = status,
    owner = 0,
    notify = () => {},
    tap = (_url: string) => {}
  const off = bindNavigationLinks({
    phase: () => phase,
    scope: () => {
      const at = owner
      return { current: () => at === owner && phase === 'signed-in' }
    },
    subscribeAccount: (fn) => {
      notify = fn
      return () => {}
    },
    initial: () => cold.promise,
    listen: (fn) => {
      tap = fn
      return () => {}
    },
    open,
  })
  return {
    cold,
    open,
    tap,
    off,
    set(p: string) {
      phase = p
      owner++
      notify()
    },
  }
}
it('retains a cold lane hint only through initial restore, and gives a subsequent warm tap precedence', async () => {
  const t = setup()
  t.cold.resolve(url)
  await t.cold.promise
  expect(t.open).not.toHaveBeenCalled()
  t.set('signed-in')
  expect(t.open.mock.calls[0]?.[0]).toEqual({ key: expect.stringContaining('/lane:443d927b') })
  t.tap('phosphor://auth/callback?code=opaque')
  t.tap('phosphor://')
  expect(t.open).toHaveBeenCalledTimes(2)
  expect(t.open.mock.lastCall?.[0]).toEqual({ home: true })
  t.off()
})
it('cannot deliver an old cold URL after logout, even to the same user; signed-out taps do not queue writes or navigation', async () => {
  const t = setup('signed-in')
  t.set('signed-out')
  t.tap(url)
  t.set('signed-in')
  t.cold.resolve(url)
  await t.cold.promise
  expect(t.open).not.toHaveBeenCalled()
  t.tap(url)
  expect(t.open).toHaveBeenCalledTimes(1)
  t.off()
})
it('discards cold navigation when restore ends signed out and ignores a late launch URL after a warm link', async () => {
  const t = setup()
  t.cold.resolve(url)
  await t.cold.promise
  t.set('signed-out')
  t.set('signed-in')
  expect(t.open).not.toHaveBeenCalled()
  t.off()
  const v = setup('signed-in')
  v.tap('phosphor://')
  v.cold.resolve(url)
  await v.cold.promise
  expect(v.open).toHaveBeenCalledTimes(1)
  v.off()
})
