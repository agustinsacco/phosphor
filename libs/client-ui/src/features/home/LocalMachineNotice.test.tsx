// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { LocalMachineStatus } from '@phosphor/shared/ipc'
import {
  createFakePhosphor,
  installFakePhosphor,
} from '../../../../../apps/desktop/test/renderer/helpers/fakePhosphor'
import { DESKTOP_PLATFORM, PlatformProvider, WIDE_BROWSER_PLATFORM } from '@/platform/Platform'
import { LocalMachineNotice } from './LocalMachineNotice'

let current: LocalMachineStatus
let restore: () => void
let fake: ReturnType<typeof createFakePhosphor>
let root: ReturnType<typeof createRoot>
let el: HTMLDivElement
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  fake = createFakePhosphor({ 'app:localMachine': () => current })
  restore = installFakePhosphor(fake)
  el = document.createElement('div')
  root = createRoot(el)
})
afterEach(() => {
  act(() => root.unmount())
  restore()
  fake.dispose()
  vi.unstubAllGlobals()
})
async function show(browser = false) {
  await act(async () =>
    root.render(
      <PlatformProvider value={browser ? WIDE_BROWSER_PLATFORM : DESKTOP_PLATFORM}>
        <LocalMachineNotice />
      </PlatformProvider>,
    ),
  )
}

it('shows a locked Mac’s reason and waiting lanes on the home screen', async () => {
  current = {
    mode: 'daemon',
    migration: 'not-needed',
    service: 'down',
    blocked: { reason: 'setup', waitingLanes: 12 },
  }
  await show()
  expect(el.textContent).toContain('This computer’s lanes are moving to the Phosphor service')
  expect(el.textContent).toContain('12 lanes are waiting to move. Nothing was deleted.')
  expect(el.textContent).toContain('Settings → Advanced')
})

it('shows the over-limit notice with what to archive or remove', async () => {
  current = {
    mode: 'in-app',
    migration: 'failed',
    failure: { step: 'plan', code: 'limits' },
    notice: 'limits',
    limits: { folders: 10, lanes: 1001, maxFolders: 64, maxLanes: 1000 },
  }
  await show()
  expect(el.textContent).toContain('Archive or delete at least 1 lane')
})

it('shows a refusal the user must fix with what to change', async () => {
  current = {
    mode: 'in-app',
    migration: 'failed',
    failure: { step: 'plan', code: 'incomplete-sessions' },
    refusal: { code: 'incomplete-sessions', count: 2, items: ['/Users/me/a.jsonl'] },
  }
  await show()
  expect(el.textContent).toContain('/Users/me/a.jsonl')
})

it('in-app consent: names the other service and where to continue setup', async () => {
  current = { mode: 'in-app', migration: 'consent-needed', notice: 'other-daemon' }
  await show()
  expect(el.textContent).toContain('Another Phosphor service already runs lanes on this computer')
  expect(el.textContent).toContain('Continue setup')
})

it('shows nothing for a healthy Mac or on the PWA', async () => {
  current = { mode: 'daemon', migration: 'committed', service: 'ready' }
  await show()
  expect(el.textContent).toBe('')
  current = { mode: 'daemon', migration: 'not-needed', blocked: { reason: 'setup' } }
  await show(true)
  expect(el.textContent).toBe('')
})
