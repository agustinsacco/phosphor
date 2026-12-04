// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DESKTOP_PLATFORM, PlatformProvider, type Platform } from '@/platform/Platform'
import { NavigationProvider, type Navigation } from '@/navigation/Navigation'
import { useChatStore } from '@/stores/chat'
import { useMachinesStore } from '@/stores/machines'
import { useRemoteLanesStore, machineLabel } from '@/stores/remoteLanes'
import { useSessionsStore } from '@/stores/sessions'
import type { MachineView } from '@shared/control-api'
import type { HostConnectionView, HostLaneView } from '@shared/ipc'
import { remoteActivity } from './machineIdentity'
import { MachineScopeMenu } from './MachineScopeMenu'
import { RUNNING_VISIBLE } from './runningLanes'

/**
 * A machine that works opens its lanes inside the scope menu, and a lane row goes
 * to that lane. These tests read the menu the way the sidebar does: the rows, the
 * words beside them, and what a click asks the shell to do.
 *
 * The anchored box is mocked the way `MachineScopeMenu.test.tsx` mocks it, so the
 * room under the trigger is a known number rather than whatever jsdom thinks a
 * window is.
 */
vi.mock('@floating-ui/dom', () => ({
  autoUpdate: (_reference: unknown, _floating: unknown, update: () => void) => {
    update()
    return () => {}
  },
  computePosition: async (_reference: HTMLElement, floating: HTMLElement) => {
    floating.style.maxHeight = '359px'
    return { x: 8, y: 132, placement: 'bottom-start' as const, middlewareData: {} }
  },
  offset: vi.fn(),
  flip: vi.fn(),
  shift: vi.fn(),
  size: vi.fn(),
}))

const BEE1 = 'bee1'
const BEE2 = 'bee2'
const OFFLINE = 'stark'
const minutesAgo = (minutes: number): string =>
  new Date(Date.now() - minutes * 60_000).toISOString()

const lane = (
  id: string,
  title: string,
  activity: HostLaneView['activity'],
  minutes: number,
): HostLaneView =>
  ({
    laneId: id,
    repositoryId: 'repo-1',
    cwd: `/remote/${id}`,
    title,
    branch: null,
    worktree: false,
    model: null,
    activity,
    createdAt: minutesAgo(minutes + 60),
    updatedAt: minutesAgo(minutes),
    attention: 0,
    read: 0,
  }) as unknown as HostLaneView

const host = (state: HostConnectionView['state'], lanes: HostLaneView[]): HostConnectionView => ({
  state,
  connectionToken: 't',
  capabilities: ['sessions.read'],
  repositories: [{ id: 'repo-1', name: 'phosphor', path: '/remote' }],
  lanes,
})

const hosts: Record<string, HostConnectionView> = {
  // Two working and one asking: the words on the row and the rows it opens have to
  // agree, because both come from this lane list.
  [BEE1]: host('ready', [
    lane('l-1', 'port rpc drift guards', 'working', 2),
    lane('l-2', 'split client-ui stores', 'working', 6),
    lane('l-3', 'audit size budgets', 'needs-input', 18),
    lane('l-4', 'nightly usage rollup', 'idle', 30),
  ]),
  [BEE2]: host('ready', [lane('l-9', 'host telemetry windows', 'idle', 3)]),
  // A Host that is not ready still holds the lane list it last had. Nothing has
  // confirmed any of it, so nothing may be offered from it.
  [OFFLINE]: host('reconnecting', [lane('l-7', 'pack the brain bundle', 'working', 9)]),
}

const ids = [BEE1, BEE2, OFFLINE]
/** The counts the sidebar hands the menu, from the same lanes the rows read. */
const activity = Object.fromEntries(
  ids.map((id) => [
    id,
    { ...remoteActivity(hosts[id]), new: 0, ...(id === BEE1 ? { new: 1 } : {}) },
  ]),
)
// Desktop, minus This Mac's lanes: every row here is a Host machine's.
const platform: Platform = { ...DESKTOP_PLATFORM, localLanes: false }
const machine = (id: string): MachineView =>
  ({ id, name: id, reachable: true, lastSeenAt: minutesAgo(1) }) as unknown as MachineView

let root: Root
let container: HTMLDivElement
let went: Navigation['location'][]

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  Element.prototype.scrollIntoView = vi.fn()
  went = []
  useMachinesStore.setState({
    remoteEnabled: true,
    adding: false,
    directoryLoaded: true,
    nowMs: Date.now(),
    machines: [machine(BEE1), machine(BEE2), machine(OFFLINE)],
  })
  useRemoteLanesStore.setState({
    hosts: structuredClone(hosts) as never,
    filter: 'all',
    snapshotStatus: 'ready',
    error: null,
  })
  useSessionsStore.setState({ live: {}, unread: {}, disk: {}, seenSessions: {} })
  useChatStore.setState({ sessions: {} })
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

function render(
  options: {
    onScope?: () => void
    platform?: Platform
    activity?: Record<string, { running: number; new: number; needsYou: number }>
  } = {},
): () => void {
  const onScope = options.onScope ?? vi.fn()
  const platformValue = options.platform ?? platform
  const rows = options.activity ?? activity
  const navigation: Navigation = {
    location: { to: 'lanes' },
    navigate: (next) => void went.push(next),
  }
  act(() =>
    root.render(
      <NavigationProvider value={navigation}>
        <PlatformProvider value={platformValue}>
          <MachineScopeMenu ids={ids} activity={rows} onScope={onScope} />
        </PlatformProvider>
      </NavigationProvider>,
    ),
  )
  return onScope
}

async function open(): Promise<void> {
  await act(async () => {
    document.querySelector<HTMLButtonElement>('button[aria-label="Machine filter"]')?.click()
  })
}
function click(element: Element): void {
  act(() => (element as HTMLElement).click())
}
function press(key: string): void {
  act(() => {
    document
      .querySelector('[role=listbox]')
      ?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
  })
}
function option(text: string): HTMLElement {
  const found = [...document.querySelectorAll('[role=option]')].find((o) =>
    o.textContent?.includes(text),
  )
  if (!found) throw new Error(`Missing option ${text}`)
  return found as HTMLElement
}
const rows = (): HTMLElement[] => [
  ...document.querySelectorAll<HTMLElement>('[data-testid=menu-sub-row]'),
]
const disclosureFor = (machineId: string): HTMLElement | undefined =>
  [...document.querySelectorAll('button')].find(
    (b) => b.getAttribute('aria-label')?.endsWith(`on ${machineId}`) ?? false,
  )
const menuBox = (): HTMLElement => document.querySelector('[data-popup-menu]') as HTMLElement

describe('which machines can open', () => {
  it('offers a disclosure only where the machine’s words name lanes', async () => {
    render()
    await open()
    expect(disclosureFor(BEE1)?.getAttribute('aria-label')).toBe('Show the 3 lanes on bee1')
    expect(disclosureFor(BEE2)).toBeUndefined()
    // A Host still connecting says so instead of counting, and offers nothing.
    expect(option(OFFLINE).textContent).toContain('Connecting')
    expect(disclosureFor(OFFLINE)).toBeUndefined()
  })

  it('says the same number of lanes on the row and in the rows it opens', async () => {
    render()
    await open()
    expect(option(BEE1).textContent).toContain('2 running')
    expect(option(BEE1).textContent).toContain('1 needs you')
    click(disclosureFor(BEE1)!)
    // Three working-or-asking lanes, and the idle fourth kept out of the count
    // and out of the list.
    expect(rows()).toHaveLength(3)
    expect(rows().map((r) => r.textContent)).toEqual([
      expect.stringContaining('audit size budgets'),
      expect.stringContaining('port rpc drift guards'),
      expect.stringContaining('split client-ui stores'),
    ])
  })

  it('names a lane for a screen reader as the action it is', async () => {
    render()
    await open()
    click(disclosureFor(BEE1)!)
    expect(rows()[0]?.getAttribute('aria-label')).toContain('Open audit size budgets, needs you')
    expect(rows()[0]?.hasAttribute('aria-selected')).toBe(false)
  })
})

describe('opening a machine', () => {
  it('opens its lanes without choosing it', async () => {
    const onScope = vi.fn()
    render({ onScope })
    await open()
    click(disclosureFor(BEE1)!)
    expect(rows()).toHaveLength(3)
    expect(onScope).not.toHaveBeenCalled()
    expect(useRemoteLanesStore.getState().filter).toBe('all')
  })

  it('opens one machine at a time', async () => {
    render()
    await open()
    click(disclosureFor(BEE1)!)
    const withTwo = host('ready', [lane('l-20', 'docs: present-tense sweep', 'working', 4)])
    act(() =>
      useRemoteLanesStore.setState({
        hosts: { ...useRemoteLanesStore.getState().hosts, [BEE2]: withTwo } as never,
      }),
    )
    click(disclosureFor(BEE2)!)
    expect(rows().map((r) => r.textContent)).toEqual([
      expect.stringContaining('docs: present-tense sweep'),
    ])
  })

  it('lists at most three lanes, then sends the rest to that machine’s list', async () => {
    const onScope = vi.fn()
    render({ onScope })
    act(() =>
      useRemoteLanesStore.setState({
        hosts: {
          ...useRemoteLanesStore.getState().hosts,
          [BEE1]: host('ready', [
            ...Array.from({ length: RUNNING_VISIBLE + 2 }, (_, i) =>
              lane(`many-${i}`, `lane ${i}`, 'working', i + 1),
            ),
          ]),
        } as never,
      }),
    )
    await open()
    click(disclosureFor(BEE1)!)
    expect(rows()).toHaveLength(RUNNING_VISIBLE + 1)
    expect(option('+2 more on bee1').textContent).toContain('+2 more on bee1')
    click(option('+2 more on bee1'))
    // The rest of them live in the machine's own list, so this chooses the scope.
    expect(onScope).toHaveBeenCalledWith(BEE1)
    expect(went).toHaveLength(0)
  })
})

describe('going to a lane', () => {
  it('opens the lane and closes the menu', async () => {
    render()
    await open()
    click(disclosureFor(BEE1)!)
    click(rows()[1]!)
    expect(went).toEqual([{ to: 'lane', lane: { hostId: BEE1, laneId: 'l-1' } }])
    expect(document.querySelector('[data-popup-menu]')).toBeNull()
  })

  it('keeps a machine that is unreachable out of reach', async () => {
    render()
    await open()
    expect(disclosureFor(OFFLINE)).toBeUndefined()
    expect(document.body.textContent).not.toContain('pack the brain bundle')
  })
})

describe('what a short window still shows', () => {
  it('keeps All machines and + Add machine outside the scroll', async () => {
    render()
    await open()
    // The box itself never scrolls any more. It used to, and its last rows fell
    // past the window's bottom edge: `All machines` and `+ Add machine` first.
    expect(menuBox().className).not.toContain('overflow-y-auto')
    expect(menuBox().className).toContain('flex-col')
    click(disclosureFor(BEE1)!)
    const scroller = menuBox().querySelector('.overflow-y-auto')
    expect(scroller).not.toBeNull() // the machine list is the part that gives
    expect(scroller?.contains(option(BEE1) as Node)).toBe(true)
    expect(scroller?.contains(option('port rpc drift guards') as Node)).toBe(true)
    expect(scroller?.contains(option('All machines') as Node)).toBe(false)
    expect(scroller?.contains(option('+ Add machine') as Node)).toBe(false)
    expect(menuBox().textContent).toContain('+ Add machine')
  })
})

describe("This Mac's own lanes", () => {
  const LOCAL = 'live-1'
  // What the sidebar hands the scope control for This Mac, beside the machines'.
  const localActivity = {
    ...activity,
    local: { running: 1, new: 0, needsYou: 0 },
  }
  beforeEach(() => {
    useSessionsStore.setState({
      live: { [LOCAL]: { phosphorId: LOCAL, workspacePath: '/w', diskPath: '/w/s.jsonl' } },
      disk: {
        '/w': [
          {
            path: '/w/s.jsonl',
            name: 'fix tool-name guard flake',
            firstUserText: 'fix the flake',
            cwd: '/w',
            mtimeMs: Date.now() - 3 * 60_000,
          },
        ] as never,
      },
      unread: {},
      seenSessions: {},
    })
    useChatStore.getState().ensure(LOCAL)
    useChatStore.setState((s) => ({
      sessions: {
        ...s.sessions,
        [LOCAL]: { ...s.sessions[LOCAL]!, isStreaming: true, agentStartedAt: Date.now() - 60_000 },
      },
    }))
  })

  it('offers the lane this window is watching, and goes to it', async () => {
    render({ platform: { ...DESKTOP_PLATFORM, localLanes: true }, activity: localActivity })
    await open()
    const trigger = disclosureFor(machineLabel('local'))
    if (!trigger) throw new Error('Missing disclosure for the local machine')
    click(trigger)
    expect(rows().map((r) => r.textContent)).toEqual([
      expect.stringContaining('fix tool-name guard flake'),
    ])
    click(rows()[0]!)
    expect(went).toEqual([{ to: 'lane', lane: { sessionId: LOCAL } }])
    expect(document.querySelector('[data-popup-menu]')).toBeNull()
  })

  it('keeps an idle lane out of the disclosure', async () => {
    useChatStore.setState((s) => ({
      sessions: { ...s.sessions, [LOCAL]: { ...s.sessions[LOCAL]!, isStreaming: false } },
    }))
    render({ platform: { ...DESKTOP_PLATFORM, localLanes: true }, activity: localActivity })
    await open()
    const local = machineLabel('local')
    const labels = [...document.querySelectorAll('button[aria-label^="Show the"]')].map((b) =>
      b.getAttribute('aria-label'),
    )
    expect(labels.some((l) => l?.endsWith(`on ${local}`))).toBe(false)
    expect(document.body.textContent).not.toContain('fix tool-name guard flake')
  })
})

describe('the keyboard', () => {
  it('opens and closes a machine with → and ←', async () => {
    act(() => useRemoteLanesStore.setState({ filter: BEE1 }))
    render()
    await open()
    press('ArrowRight')
    expect(rows()).toHaveLength(3)
    press('ArrowLeft')
    expect(rows()).toHaveLength(0)
  })

  it('steps into the open lanes with ↓ and opens one with Enter', async () => {
    act(() => useRemoteLanesStore.setState({ filter: BEE1 }))
    render()
    await open()
    press('ArrowRight')
    press('ArrowDown')
    press('Enter')
    expect(went).toEqual([{ to: 'lane', lane: { hostId: BEE1, laneId: 'l-3' } }])
  })
})
