// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import {
  createFakePhosphor,
  installFakePhosphor,
} from '../../../../../apps/desktop/test/renderer/helpers/fakePhosphor'
import { AgentChanges } from './AgentChanges'

const base = {
  at: 123,
  principal: 'agent:host:0000-1111-2222-3333/lane:4444-5555-6666-7777',
  laneTitle: 'Harbor',
  scope: 'self',
  argsSummary: '{}',
  decision: 'allowed',
  undo: false,
}
const rows = [
  {
    ...base,
    id: 'read-1',
    op: 'brain.search',
    tier: 'read',
    result: '<background-data source="phosphor-brain">Saved notes about Northwind',
  },
  {
    ...base,
    id: 'write-1',
    op: 'model.set',
    tier: 'lane',
    result: 'x'.repeat(200),
  },
]
const el = document.createElement('div')
let root: ReturnType<typeof createRoot>
let fake: ReturnType<typeof createFakePhosphor>
let restore: () => void

afterEach(() => {
  act(() => root.unmount())
  el.remove()
  restore()
  fake.dispose()
  vi.unstubAllGlobals()
})

it('keeps read output out of the change list and wraps long rows inside the panel', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  fake = createFakePhosphor({
    'ops:run': async () => ({
      status: 'ok' as const,
      data: rows,
      applies: 'now' as const,
      text: '',
    }),
  })
  restore = installFakePhosphor(fake)
  document.body.append(el)
  root = createRoot(el)
  await act(async () => root.render(<AgentChanges machine="local" />))
  await act(async () => {})
  // A read changes nothing: its output (here, recalled Brain notes) stays out of Settings.
  expect(el.textContent).toContain('brain › search')
  expect(el.textContent).not.toContain('background-data')
  // The lane title stands in for the long principal id.
  expect(el.textContent).not.toContain('lane:4444')
  // Long ids and results wrap instead of widening the panel.
  const list = el.querySelector('ul')!
  expect(list.className).toContain('min-w-0')
  expect(list.className).toContain('[overflow-wrap:anywhere]')
})
