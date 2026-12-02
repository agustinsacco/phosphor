// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { LocalMachineStatus } from '@phosphor/shared/ipc'
import {
  createFakePhosphor,
  installFakePhosphor,
} from '../../../../../../../apps/desktop/test/renderer/helpers/fakePhosphor'
import { PlatformProvider, WIDE_BROWSER_PLATFORM, DESKTOP_PLATFORM } from '@/platform/Platform'
import { LocalServiceSection } from './LocalServiceSection'
import { useMachineUpdatesStore } from '@/stores/machineUpdates'
import type { MachineUpdateEntry } from '@/features/updates/machineUpdateState'

const ready: LocalMachineStatus = {
  mode: 'daemon',
  migration: 'committed',
  service: 'ready',
  serviceVersion: '1.2.3',
}
let current: LocalMachineStatus
const read = vi.fn(() => current)
const action = vi.fn(async (): Promise<{ ok: boolean; message?: string; restart?: true }> => ({
  ok: true,
  message: 'Started: service.update',
}))
const relaunch = vi.fn(async () => ({ ok: true }))
const makeFake = () =>
  createFakePhosphor({
    'app:localMachine': read,
    'app:localMachineAction': action,
    'app:relaunch': relaunch,
    'app:about': () => ({
      appVersion: '0.1.760',
      electron: '39',
      chrome: '142',
      node: '22',
      platform: 'linux',
      arch: 'x64',
    }),
  })
let fake: ReturnType<typeof makeFake>,
  restore: () => void,
  root: ReturnType<typeof createRoot>,
  el: HTMLDivElement
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.clearAllMocks()
  current = ready
  fake = makeFake()
  restore = installFakePhosphor(fake)
  el = document.createElement('div')
  root = createRoot(el)
})
afterEach(() => {
  act(() => root.unmount())
  useMachineUpdatesStore.setState({ byMachine: {} })
  restore()
  fake.dispose()
  vi.unstubAllGlobals()
})
async function show(browser = false) {
  await act(async () =>
    root.render(
      <PlatformProvider value={browser ? WIDE_BROWSER_PLATFORM : DESKTOP_PLATFORM}>
        <LocalServiceSection machine="local" />
      </PlatformProvider>,
    ),
  )
}
function push(next: LocalMachineStatus) {
  current = next
  act(() => fake.events.onLocalMachineChanged.emit(next))
}
async function click(label: string) {
  const b = [...el.querySelectorAll('button')].find((b) => b.textContent === label)
  expect(b, label).toBeDefined()
  await act(async () => b!.click())
}
it('never reads or shows the local service card on the PWA', async () => {
  await show(true)
  expect(read).not.toHaveBeenCalled()
  expect(el.textContent).toBe('')
})
it('names another service Desktop cannot reach, with what to do and diagnostics, never Continue setup', async () => {
  current = {
    mode: 'in-app',
    migration: 'consent-needed',
    notice: 'other-daemon',
    readOnly: true,
    otherService: { pid: 4242, role: 'phosphor run' },
  }
  await show()
  expect(el.textContent).toContain(
    'Another Phosphor service (pid 4242, phosphor run) runs this computer’s lanes, and Phosphor can’t reach it. Add it as a machine or stop it, then restart Phosphor.',
  )
  expect(el.textContent).not.toContain('Continue setup')
  await click('Export diagnostics')
  expect(action).toHaveBeenCalledWith('export-diagnostics')
})
it('names an unknown lock holder as another service, with diagnostics', async () => {
  current = {
    mode: 'in-app',
    migration: 'consent-needed',
    notice: 'other-daemon',
    readOnly: true,
    otherService: {},
  }
  await show()
  expect(el.textContent).toContain(
    'Another Phosphor service runs this computer’s lanes, and Phosphor can’t reach it. Add it as a machine or stop it, then restart Phosphor.',
  )
  expect(el.textContent).not.toContain('Continue setup')
  expect(el.textContent).toContain('Export diagnostics')
})
it('shows the consent notice and explicit action and limits restart to a committed in-app migration', async () => {
  current = { mode: 'in-app', migration: 'consent-needed' }
  await show()
  expect(el.textContent).toContain('Another Phosphor service already runs lanes on this computer.')
  await click('Continue setup')
  expect(action).toHaveBeenCalledWith('consent-migration')
  push({ mode: 'in-app', migration: 'committed' })
  expect(el.textContent).toContain('Restart Phosphor to finish setting up this computer.')
  push(ready)
  expect(el.textContent).not.toContain('Restart to finish')
})

it('says in-app why the Phosphor service is not set up yet, and what happens next', async () => {
  const inApp: LocalMachineStatus = { mode: 'in-app', migration: 'not-needed' }
  current = {
    ...inApp,
    install: { state: 'failed', detail: 'pi: pi --version failed: env: node: No such file' },
  }
  await show()
  expect(el.textContent).toContain('This computer keeps running its lanes in Desktop.')
  expect(el.textContent).toContain('Couldn’t set up the Phosphor service')
  expect(el.textContent).toContain('pi: pi --version failed: env: node: No such file')
  push({ ...inApp, install: { state: 'installing', step: 'download', version: '0.2.93' } })
  expect(el.textContent).toContain('Downloading the Phosphor service 0.2.93')
  push({ ...inApp, install: { state: 'installed', version: '0.2.93' } })
  expect(el.textContent).toContain(
    'Phosphor service 0.2.93 is installed. This computer moves its lanes to it the next time Phosphor starts.',
  )
})

it('explains the key and offers an explicit key access retry after failure', async () => {
  current = { ...ready, service: 'down', ownerKeyAccess: 'checking' }
  await show()
  expect(el.textContent).toContain('respond in its own dialog')
  expect(el.textContent).not.toContain('Retry key access')
  push({ ...current, ownerKeyAccess: 'unavailable' })
  expect(el.textContent).toContain('Keychain or keyring')
  expect([...el.querySelectorAll('button')].some((b) => b.textContent === 'Retry')).toBe(false)
  await click('Retry key access')
  expect(action).toHaveBeenCalledWith('retry-owner-key')
  push(ready)
  expect(el.textContent).not.toContain('Retry key access')
})

it('says when the move committed but this Mac’s old settings still need repair', async () => {
  current = {
    ...ready,
    migration: 'repairing',
    step: 'quarantine',
    failure: { step: 'quarantine', code: 'post-commit-pending' },
  }
  await show()
  expect(el.textContent).toContain('This computer’s lanes are on the Phosphor service')
  expect(el.textContent).toContain('Phosphor tries again when it restarts')
  expect(el.textContent).toContain('quarantine: post-commit-pending')
  await click('Export diagnostics')
  expect(action).toHaveBeenCalledWith('export-diagnostics')
  push(ready)
  expect(el.textContent).not.toContain('tries again when it restarts')
})

it('locks This Mac until its lanes move: says how many wait, why, and offers Retry', async () => {
  current = {
    mode: 'daemon',
    migration: 'not-needed',
    service: 'down',
    blocked: { reason: 'setup', waitingLanes: 12 },
    install: { state: 'failed', detail: 'systemctl --user: no user session' },
  }
  await show()
  expect(el.textContent).toContain('This computer’s lanes are moving to the Phosphor service')
  expect(el.textContent).toContain('12 lanes are waiting to move. Nothing was deleted.')
  expect(el.textContent).toContain('systemctl --user: no user session')
  expect(el.textContent).not.toContain('Start service')
  await click('Retry')
  expect(action).toHaveBeenCalledWith('retry-migration')
  push({ ...current, blocked: { reason: 'unsupported' } })
  expect(el.textContent).toContain('no Phosphor service release for this computer')
})

it('a refusal the user must fix: in-app, naming the folder, repo or routine and what to do', async () => {
  current = {
    mode: 'in-app',
    migration: 'failed',
    failure: { step: 'plan', code: 'folder-spellings' },
    refusal: { code: 'folder-spellings', items: ['/Users/me/link-to-app'] },
  }
  await show()
  expect(el.textContent).toContain('/Users/me/link-to-app')
  expect(el.textContent).toContain('Remove the extra')
  // An unchanged refusal is shown again, not retried, until Retry or a day passes.
  expect(el.textContent).toContain('press Retry')
  expect(el.textContent).not.toContain('next time Phosphor starts')
  expect(el.textContent).not.toContain('Couldn’t finish setting up')
  push({
    ...current,
    failure: { step: 'plan', code: 'incomplete-worktrees' },
    refusal: { code: 'incomplete-worktrees', count: 1, items: ['/Users/me/repo'] },
  })
  expect(el.textContent).toContain('/Users/me/repo')
  expect(el.textContent).toContain('git worktree list')
  await click('Export diagnostics')
  expect(action).toHaveBeenCalledWith('export-diagnostics')
})

it('over the limits: names the counts, the limits and what to archive or remove', async () => {
  current = {
    mode: 'in-app',
    migration: 'failed',
    failure: { step: 'plan', code: 'limits' },
    notice: 'limits',
    limits: { folders: 70, lanes: 1200, maxFolders: 64, maxLanes: 1000 },
  }
  await show()
  expect(el.textContent).toContain('70 folders and 1200 lanes')
  expect(el.textContent).toContain('at most 64 folders and 1000 lanes')
  expect(el.textContent).toContain('Remove at least 6 folders from the sidebar')
  expect(el.textContent).toContain('Archive or delete at least 200 lanes')
  expect(el.textContent).toContain('next time Phosphor starts')
  expect(el.textContent).not.toContain('Couldn’t finish setting up')
})

it('offers Start service for a genuine outage, not a shutdown during an update', async () => {
  current = { ...ready, service: 'down' }
  await show()
  expect(el.textContent).toContain('Start service')
  push(ready)
  expect(el.textContent).not.toContain('Start service')
})

it('installed while in-app: says when the lanes move, the versions, and restarts on Restart Phosphor', async () => {
  current = {
    mode: 'in-app',
    migration: 'not-needed',
    install: { state: 'installed', version: '0.2.116' },
  }
  await show()
  expect(el.textContent).toContain('Ready to move lanes to the Phosphor service')
  expect(el.textContent).toContain('Restart Phosphor to move them now.')
  expect(el.textContent).toContain('Desktop0.1.760')
  expect(el.textContent).toContain('Phosphor service0.2.116')
  await click('Restart Phosphor')
  expect(relaunch).toHaveBeenCalledTimes(1)
  expect(action).not.toHaveBeenCalled()
})

it('offers Restart Phosphor beside an answer whose fix is a restart', async () => {
  current = { mode: 'in-app', migration: 'reverted' }
  action.mockResolvedValueOnce({
    ok: true,
    message: 'Restart Phosphor to try moving this computer’s lanes again.',
    restart: true,
  })
  await show()
  expect([...el.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Retry'])
  await click('Retry')
  expect(action).toHaveBeenCalledWith('retry-migration')
  expect(el.textContent).toContain('Restart Phosphor to try moving this computer’s lanes again.')
  await click('Restart Phosphor')
  expect(relaunch).toHaveBeenCalledTimes(1)
})

it('says the service runs the lanes once it is ready', async () => {
  await show()
  expect(el.textContent).toContain('Lanes run on the Phosphor service')
  expect(el.textContent).toContain('Phosphor service1.2.3')
  expect(el.querySelectorAll('button')).toHaveLength(0)
})

it('lists the newest service release beside the installed one, flagged as an update', async () => {
  current = {
    mode: 'in-app',
    migration: 'not-needed',
    install: { state: 'installed', version: '0.2.116', latest: '0.2.120' },
  }
  await show()
  expect(el.textContent).toContain('Phosphor service0.2.116')
  expect(el.textContent).toContain('Latest service0.2.120 · newer than the installed service')
})

it('never calls an older offer newer than the running service', async () => {
  current = { ...ready, serviceVersion: '0.2.120' }
  useMachineUpdatesStore.setState({ byMachine: { local: { offer: { version: '0.2.116' } } } })
  await show()
  expect(el.textContent).not.toContain('Latest service')
})

it('disables Restart Phosphor while a service update is in flight', async () => {
  current = {
    ...ready,
    migration: 'repairing',
    failure: { step: 'quarantine', code: 'post-commit-pending' },
  }
  const run: MachineUpdateEntry['run'] = {
    path: 'op',
    started: 1,
    step: 'downloading',
    shownAt: 1,
    reached: 'downloading',
  }
  useMachineUpdatesStore.setState({ byMachine: { local: { run } } })
  await show()
  const restart = [...el.querySelectorAll('button')].find(
    (b) => b.textContent === 'Restart Phosphor',
  )
  expect(restart?.disabled).toBe(true)
  act(() => useMachineUpdatesStore.setState({ byMachine: {} }))
  expect(restart?.disabled).toBe(false)
})

it('keeps Restart Phosphor after the quit is cancelled', async () => {
  current = {
    mode: 'in-app',
    migration: 'not-needed',
    install: { state: 'installed', version: '0.2.116' },
  }
  relaunch.mockResolvedValueOnce({ ok: false, message: 'Restart cancelled.' } as never)
  await show()
  await click('Restart Phosphor')
  expect(el.textContent).toContain('Restart cancelled.')
  await click('Restart Phosphor')
  expect(relaunch).toHaveBeenCalledTimes(2)
})
