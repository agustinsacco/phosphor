// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { OpsRunRequest } from '@phosphor/shared/host-protocol-ops'
import { PendingApprovals } from './PendingApprovals'

/* Settings → Agent's pending approvals: a failed refresh keeps what was last read, and an
 * open Review whose ask expires says so and refuses Approve. */

const confirmId = '00000000-0000-4000-8000-000000000001'
const ask = (expiresAt: number) => ({
  confirmId,
  digest: 'ab'.repeat(32),
  state: 'pending',
  expiresAt,
  op: 'archive.purge',
  title: 'Purge archives',
  message: 'Remove archive abc?',
  origin: { kind: 'local', label: 'Command line' },
  items: [{ hostId: null, op: 'archive.purge', ids: ['abc'], labels: ['old lane'] }],
})
const ok = (data: unknown) => ({ status: 'ok', applies: 'now', text: 'Done', data })
const invoke = vi.fn()
let root: Root
const button = (text: string) =>
  [...document.body.querySelectorAll('button')].find((b) => b.textContent?.trim() === text)
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('phosphor', { invoke })
  window.matchMedia = vi
    .fn()
    .mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })
  root = createRoot(document.body.appendChild(document.createElement('div')))
})
afterEach(() => {
  act(() => root.unmount())
  document.body.innerHTML = ''
  invoke.mockReset()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('keeps the last good list, marked stale, when a refresh fails', async () => {
  invoke.mockResolvedValueOnce(ok([ask(Date.now() + 600_000)]))
  await act(async () => root.render(<PendingApprovals machine="local" />))
  expect(document.body.textContent).toContain('Purge archives')
  invoke.mockRejectedValueOnce(new Error('offline'))
  await act(async () => {
    window.dispatchEvent(new Event('focus'))
  })
  expect(document.body.textContent).toContain('Purge archives')
  expect(document.body.textContent).toContain('Could not refresh')
})

it('an open Review whose ask expires says so and disables Approve', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  invoke.mockImplementation(async (_ch, _target, req: OpsRunRequest) =>
    ok(req.op === 'confirm.list' ? [ask(Date.now() + 5_000)] : null),
  )
  await act(async () => root.render(<PendingApprovals machine="local" />))
  await act(async () => button('Review')!.click())
  await vi.waitFor(() => expect(button('Approve')!.disabled).toBe(false))
  await act(async () => vi.advanceTimersByTimeAsync(6_000))
  expect(document.body.textContent).toContain('This request expired')
  expect(button('Approve')!.disabled).toBe(true)
})
