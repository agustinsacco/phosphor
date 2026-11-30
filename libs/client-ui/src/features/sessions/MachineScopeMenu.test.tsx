// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DESKTOP_PLATFORM, PlatformProvider, type Platform } from '@/platform/Platform'
import { MOCK_HOST_ID, mockRemoteHosts } from '@/dev/mockRemoteLanes'
import { useMachinesStore } from '@/stores/machines'
import { useRemoteLanesStore } from '@/stores/remoteLanes'
import { useSessionsStore } from '@/stores/sessions'
import type { MachineView } from '@shared/control-api'
import type { HostConnectionView } from '@shared/ipc'
import { MachineScopeMenu } from './MachineScopeMenu'

/**
 * Floating-ui stands in for a window with 359px of room under the trigger — what
 * a control this far down the sidebar has, and less than the `max-h-[70vh]` the
 * box asks for. Its `size` middleware is what writes that cap onto the box, so
 * the test reads the number back off the element.
 */
const ROOM_BELOW = '359px'
vi.mock('@floating-ui/dom', () => ({
  autoUpdate: (_reference: unknown, _floating: unknown, update: () => void) => {
    update()
    return () => {}
  },
  computePosition: async (_reference: HTMLElement, floating: HTMLElement) => {
    floating.style.maxHeight = ROOM_BELOW
    return { x: 8, y: 132, placement: 'bottom-start' as const, middlewareData: {} }
  },
  offset: vi.fn(),
  flip: vi.fn(),
  shift: vi.fn(),
  size: vi.fn(),
}))

const DOWN = 'bedrock'
const DOWN_HOST: HostConnectionView = {
  connectionToken: 'gone',
  state: 'down',
  capabilities: [],
  repositories: [],
  lanes: [],
}
const EMPTY = { running: 0, new: 0, needsYou: 0 }
// Desktop, minus the local lanes: the list is then exactly the machines, so a
// row's words are the machine's own and not This Mac's.
const platform: Platform = { ...DESKTOP_PLATFORM, localLanes: false }
const machine = (id: string, reachable: boolean): MachineView =>
  ({ id, name: id, reachable, lastSeenAt: new Date(0).toISOString() }) as unknown as MachineView
let root: Root
let container: HTMLDivElement

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  Element.prototype.scrollIntoView = vi.fn()
  // directoryLoaded, so opening the menu does not ask a missing Host for the directory.
  useMachinesStore.setState({
    remoteEnabled: true,
    adding: false,
    directoryLoaded: true,
    nowMs: Date.now(),
    machines: [machine(MOCK_HOST_ID, true), machine(DOWN, false)],
  })
  useRemoteLanesStore.setState({
    // The dev fixture's ready Host (one lane with an unread reply, so it says
    // "1 new") plus a Host that is down, which is what a state word is for.
    hosts: { ...mockRemoteHosts, [DOWN]: DOWN_HOST },
    filter: 'all',
    snapshotStatus: 'ready',
    error: null,
  })
  useSessionsStore.setState({ live: {}, unread: {}, disk: {}, seenSessions: {} })
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
})
function render(onScope = vi.fn()): ReturnType<typeof vi.fn> {
  act(() =>
    root.render(
      <PlatformProvider value={platform}>
        <MachineScopeMenu
          ids={[MOCK_HOST_ID, DOWN]}
          activity={{ [MOCK_HOST_ID]: { running: 0, new: 1, needsYou: 0 }, [DOWN]: EMPTY }}
          onScope={onScope}
        />
      </PlatformProvider>,
    ),
  )
  return onScope
}
function click(label: string): void {
  const button = document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)
  if (!button) throw new Error(`Missing ${label}`)
  act(() => button.click())
}
/** Opening settles the anchor in a microtask, so the test waits for it. */
async function open(): Promise<void> {
  await act(async () => {
    click('Machine filter')
  })
}
/** The box `PopupMenu` renders around the list. */
function menuBox(): HTMLElement {
  const box = document.querySelector('[data-popup-menu]')
  if (!(box instanceof HTMLElement)) throw new Error('Missing menu')
  return box
}
function option(text: string): HTMLElement {
  const found = [...document.querySelectorAll('[role=option]')].find((o) =>
    o.textContent?.includes(text),
  )
  if (!found) throw new Error(`Missing option ${text}`)
  return found as HTMLElement
}
/** The chooser's own row, inside the `MenuRow` that wraps every label. */
function scopeRow(text: string): HTMLElement {
  const row = option(text).firstElementChild?.firstElementChild
  if (!(row instanceof HTMLElement)) throw new Error(`Missing row for ${text}`)
  return row
}
const child = (row: HTMLElement, text: string): Element | undefined =>
  [...row.children].find((c) => c.textContent === text)

describe('the machine chooser’s list', () => {
  it('caps itself at the room the window has left, not at the 70vh it asks for', async () => {
    render()
    expect(() => menuBox()).toThrow('Missing menu') // closed
    await open()
    const box = menuBox()
    expect(box.style.maxHeight).toBe(ROOM_BELOW)
    // Anchored, and a child of the document: no sidebar overflow can clip it,
    // and it can move above the trigger when the room below runs out.
    expect(box.style.position).toBe('fixed')
    expect(box.parentElement).toBe(document.body)
    // The class still carries the old `max-h-[70vh]` and `absolute left-0`:
    // that is the shape the box falls back to if positioning ever fails. The
    // inline cap and the fixed position are what it honours while it is anchored.
  })

  it('says what a machine is doing on the same line as its name', async () => {
    render()
    await open()
    const row = scopeRow(MOCK_HOST_ID)
    // One line, not two: name and state are both children of the row, and the
    // state is the one pushed to the right edge. A machine used to cost two
    // lines, which is 742px of list for fourteen of them and 365px of window.
    expect(row.className).toContain('items-center')
    expect(child(row, MOCK_HOST_ID)?.parentElement).toBe(row)
    expect(child(row, '1 new')?.parentElement).toBe(row)
    expect(child(row, '1 new')?.className).toContain('ml-auto')
    // The state gives room before the name does, and neither spills the row.
    expect(child(row, MOCK_HOST_ID)?.className).toContain('min-w-0')
  })

  it('gives a machine that is not reachable a word, not a count', async () => {
    render()
    await open()
    expect(option(DOWN).textContent).toContain('Host offline')
    expect(option(DOWN).textContent).not.toContain('0 new')
  })

  it('still chooses from a list that now lives outside the sidebar', async () => {
    const onScope = render()
    await open()
    act(() => option(DOWN).click())
    // The shell owns the scope: the menu asks, it does not write the store.
    expect(onScope).toHaveBeenCalledWith(DOWN)
    expect(useRemoteLanesStore.getState().filter).toBe('all')
  })

  it('says the same thing about a machine on the control and in the list', async () => {
    useRemoteLanesStore.setState({ filter: DOWN })
    render()
    const control = container.querySelector('[data-testid=machine-filter-state]')?.textContent
    await open()
    expect(option(DOWN).textContent).toContain(control)
  })
})
