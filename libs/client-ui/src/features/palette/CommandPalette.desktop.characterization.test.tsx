// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { CommandPalette, usePaletteStore } from './CommandPalette'
import { useSessionsStore } from '@/stores/sessions'
import { useRemoteLanesStore } from '@/stores/remoteLanes'
import { useWorkspacesStore } from '@/stores/workspaces'
import { mockRemoteHosts, MOCK_HOST_ID } from '@/dev/mockRemoteLanes'

/*
 * Desktop's palette, pinned before the browser palette became a lane picker:
 * Desktop keeps its command-first order and "Open lane: <title>" rows on a Host.
 */

vi.hoisted(() => {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: () => ({ matches: false, addEventListener: () => {} }),
  })
})
vi.mock('@/lib/monaco', () => ({}))
vi.mock('@/features/files/MonacoEditor', () => ({ releaseFileModel: vi.fn() }))

let root: Root
let el: HTMLDivElement

/** Each visible row as "label", "label | Needs you" or "label | hint" (shortcut hints left out). */
const rows = (): string[] =>
  [...document.querySelectorAll<HTMLElement>('.palette-results button')].map((row) => {
    const label = row.querySelector('.text-lg')?.textContent ?? ''
    const flag = row.querySelector('.text-warning')?.textContent
    const hint = row.querySelector('.palette-hint')?.textContent ?? ''
    const shortcut = /^(Ctrl|⌘|Esc)/.test(hint)
    return [label, flag, shortcut ? '' : hint].filter(Boolean).join(' | ')
  })
async function query(text: string): Promise<string[]> {
  const input = document.querySelector<HTMLInputElement>('.palette-input')!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  return rows()
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  Element.prototype.scrollIntoView = vi.fn()
  vi.stubGlobal('phosphor', { invoke: vi.fn().mockResolvedValue([]) })
  useWorkspacesStore.setState({ recents: [] })
  el = document.createElement('div')
  document.body.append(el)
  root = createRoot(el)
})
afterEach(() => {
  act(() => root.unmount())
  el.remove()
  usePaletteStore.setState({ open: false })
  useRemoteLanesStore.setState({ hosts: {}, filter: 'local' })
  vi.unstubAllGlobals()
})

it("lists Desktop's commands first on a Host, then its lanes as Open lane rows", async () => {
  const host = structuredClone(mockRemoteHosts[MOCK_HOST_ID]!)
  const lane = host.lanes[0]!
  host.lanes = [
    { ...lane, laneId: 'old', title: 'Old idle', updatedAt: '2026-01-01T00:00:00.000Z' },
    { ...lane, laneId: 'ask', title: 'Asks', activity: 'needs-input' },
  ]
  useRemoteLanesStore.setState({ hosts: { [MOCK_HOST_ID]: host }, filter: MOCK_HOST_ID })
  useSessionsStore.setState({ activeSessionId: null, live: {}, disk: {} })
  usePaletteStore.setState({ open: true })
  await act(async () => root.render(<CommandPalette workspacePath="/mac" />))
  expect(rows()).toEqual([
    'New session',
    'Go to file…',
    'Toggle sidebar',
    'Open artifacts page',
    'Open skills page',
    'Open settings',
    'Send feedback',
    'Keyboard shortcuts',
    'Theme: light',
    'Theme: dark',
    'Theme: system',
    'Open lane: Old idle',
  ])
  expect(await query('Open lane')).toEqual(['Open lane: Old idle', 'Open lane: Asks'])
  expect(await query('New lane')).toEqual([`New lane in Demo repository | ${MOCK_HOST_ID}`])
})

it("lists This Mac's commands, then its sessions, with no Host lanes", async () => {
  useRemoteLanesStore.setState({ hosts: structuredClone(mockRemoteHosts), filter: 'local' })
  useSessionsStore.setState({ activeSessionId: null, live: {}, disk: {} })
  usePaletteStore.setState({ open: true })
  await act(async () => root.render(<CommandPalette workspacePath="/mac" />))
  expect(rows()).toEqual([
    'New session',
    'Go to file…',
    'Toggle sidebar',
    'Open artifacts page',
    'Open skills page',
    'Open settings',
    'Send feedback',
    'Keyboard shortcuts',
    'Theme: light',
    'Theme: dark',
    'Theme: system',
    'Open workspace folder…',
  ])
  expect(await query('Open lane')).toEqual([])
})
