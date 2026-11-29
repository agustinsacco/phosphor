// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { TopBar } from './TopBar'
import { useSessionsStore } from '@/stores/sessions'
import type { WorkEntry } from '@/features/chat/currentWork'

/* Desktop's Subagents button: a count of active subagents, then ! or ? in its corner. */

const work = vi.hoisted(() => ({
  current: { entries: [] as Partial<WorkEntry>[], incomplete: false },
}))
vi.hoisted(() => {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: () => ({ matches: false, addEventListener: () => {} }),
  })
})
vi.mock('@/features/worktrees/BranchControl', () => ({ BranchControl: () => null }))
vi.mock('@/features/chat/SessionMenu', () => ({ SessionMenu: () => null }))
vi.mock('@/features/chat/currentWork', () => ({
  useCurrentWork: () => ({ ...work.current, tools: {}, items: [] }),
}))

const entry = (active: number, attention = false, state = 'running'): Partial<WorkEntry> => ({
  active,
  attention,
  state,
})

it.each([
  [{ entries: [], incomplete: false }, null, null],
  [{ entries: [entry(1), entry(2), entry(0, true)], incomplete: false }, '3', null],
  [{ entries: [entry(12)], incomplete: false }, '9+', null],
  [{ entries: [entry(1, true)], incomplete: false }, '1', '!'],
  [{ entries: [entry(1)], incomplete: true }, '1', '?'],
  [{ entries: [entry(0, false, 'status unavailable')], incomplete: false }, null, '?'],
  [{ entries: [entry(1, true)], incomplete: true }, '1', '!'],
])('badges %j as count %s and mark %s', async (current, count, mark) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('phosphor', { invoke: vi.fn().mockResolvedValue(undefined) })
  work.current = current
  useSessionsStore.setState({
    activeSessionId: 'mac',
    live: { mac: { phosphorId: 'mac', workspacePath: '/mac' } },
  })
  const container = document.createElement('div')
  const root = createRoot(container)
  try {
    await act(async () => root.render(<TopBar workspacePath="/mac" />))
    const button = container.querySelector('[data-tooltip="Subagents pane"]')!.parentElement!
    const badge = button.querySelector('[data-tooltip$="subagents active"]')
    expect(badge?.textContent ?? null).toBe(count)
    if (count)
      expect(badge!.getAttribute('data-tooltip')).toBe(
        `${count === '9+' ? 12 : count} subagents active`,
      )
    const corner = button.querySelector('.text-warning')
    expect(corner?.textContent ?? null).toBe(mark)
    if (mark)
      expect(corner!.getAttribute('data-tooltip')).toBe(
        mark === '!' ? 'Needs parent attention' : 'Status unavailable',
      )
  } finally {
    act(() => root.unmount())
    vi.unstubAllGlobals()
  }
})
