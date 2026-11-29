// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AccountView } from '@shared/account'
import {
  COMPACT_PLATFORM,
  EXPO_PLATFORM,
  PlatformProvider,
  type Platform,
} from '@/platform/Platform'
import { CompactSignIn } from './CompactSignIn'

let root: Root
let el: HTMLDivElement
const invoke = vi.fn()
const signedOut = {
  account: { status: 'signed-out' },
} as unknown as AccountView

function render(platform: Platform, view: AccountView | null = signedOut): void {
  act(() =>
    root.render(
      <PlatformProvider value={platform}>
        <CompactSignIn view={view} error={null} />
      </PlatformProvider>,
    ),
  )
}
const buttons = (): string[] => [...el.querySelectorAll('button')].map((b) => b.textContent ?? '')

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('phosphor', { invoke: invoke.mockReset().mockResolvedValue(undefined) })
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => {} }))
  el = document.createElement('div')
  document.body.append(el)
  root = createRoot(el)
})
afterEach(() => {
  act(() => root.unmount())
  el.remove()
  vi.unstubAllGlobals()
})

it('characterizes the browser sign-in: GitHub, then the install offer and its iPhone note', () => {
  render(COMPACT_PLATFORM)
  expect(buttons()).toEqual(['Sign in with GitHub', 'Install Phosphor'])
  expect(el.textContent).toContain('On iPhone, sign in again from the Home Screen icon')
})

it('offers no installation where the client cannot be installed (regression)', () => {
  render({ ...COMPACT_PLATFORM, installableApp: false })
  expect(buttons()).toEqual(['Sign in with GitHub'])
  expect(el.textContent).not.toContain('Home Screen')
})

it('cancels a sign-in waiting on the system browser only where cancelSignIn allows it', async () => {
  const signingIn = { account: { status: 'signing-in' } } as unknown as AccountView
  render(COMPACT_PLATFORM, signingIn)
  expect(buttons()).not.toContain('Cancel')
  render(EXPO_PLATFORM, signingIn)
  expect(buttons()).toEqual(['Sign in with GitHub', 'Cancel'])
  await act(async () => [...el.querySelectorAll('button')].at(-1)!.click())
  expect(invoke).toHaveBeenCalledWith('account:cancelSignIn')
  render(EXPO_PLATFORM)
  expect(buttons()).toEqual(['Sign in with GitHub'])
})
