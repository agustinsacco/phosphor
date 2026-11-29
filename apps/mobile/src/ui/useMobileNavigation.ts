import { useEffect, useState, useRef } from 'react'
import { BackHandler, Keyboard } from 'react-native'
import type { Tab } from './icons'
import {
  startingMachine,
  type Lane,
  type LibraryPage,
  type MobileData,
  type NavigationHint,
  type Pane,
} from './model'

type Route =
  | { to: 'tabs' | 'search' | 'inbox' }
  | { to: 'review'; key: string; reviewId: string }
  | { to: 'lane'; key: string; pane: Pane; item?: string }
  | { to: 'new'; machine?: string; folder?: string }
const tabsRoute: Route = { to: 'tabs' }
function useRouteStack() {
  const [routes, setRoutes] = useState<Route[]>([tabsRoute])
  const route = routes[routes.length - 1]!
  function push(r: Route) {
    Keyboard.dismiss()
    setRoutes((prev) => [...prev, r])
  }
  function replace(r: Route) {
    Keyboard.dismiss()
    setRoutes((prev) => [...prev.slice(0, -1), r])
  }
  const pop = () => setRoutes((prev) => (prev.length > 1 ? prev.slice(0, -1) : prev))
  const home = () => setRoutes([tabsRoute])
  function created(key: string) {
    setRoutes((prev) =>
      prev[prev.length - 1] === route
        ? [...prev.slice(0, -1), { to: 'lane', key, pane: 'Chat' }]
        : prev,
    )
  }
  const inbox = () => {
    if (route.to !== 'inbox') push({ to: 'inbox' })
  }
  return { inbox, route, previous: routes[routes.length - 2], push, replace, pop, home, created }
}
function useHardwareBack(enabled: boolean, back: () => void) {
  useEffect(() => {
    if (!enabled) return
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      back()
      return true
    })
    return () => sub.remove()
  }, [enabled, back])
}
function useLastLocation() {
  const [last, setLast] = useState<string>()
  const [folders, setFolders] = useState(new Map<string, string>())
  function remember(machine: string, folder: string) {
    setLast(machine)
    setFolders((prev) => new Map(prev).set(machine, folder))
  }
  return { last, setLast, folders, remember }
}
export function useMobileNavigation(data: MobileData, hint?: NavigationHint | null) {
  const stack = useRouteStack(),
    { route, push, replace, inbox } = stack
  const [tab, setTab] = useState<Tab>('Home')
  const [scope, setScope] = useState<string>()
  const { last, setLast, folders, remember } = useLastLocation()
  const [library, setLibrary] = useState<LibraryPage>('Skills')
  const [query, setQuery] = useState('')
  function filter(id?: string) {
    setScope(id)
    if (id) setLast(id)
    setTab('Home')
  }
  function pick(t: Tab) {
    Keyboard.dismiss()
    stack.home()
    if (t === 'Home' && tab === t) filter()
    setTab(t)
  }
  function open(l: Lane) {
    remember(l.machineId, l.folderId)
    push({ to: 'lane', key: l.key, pane: 'Chat' })
  }
  function start(id?: string) {
    const m = startingMachine(data.machines, id ?? (tab === 'Home' ? scope : undefined) ?? last)
    const next: Route = {
      to: 'new',
      machine: m?.id,
      folder: m && (folders.get(m.id) ?? m.folders[0]?.id),
    }
    if (route.to === 'new') replace(next)
    else push(next)
  }
  function created(key: string, machine: string, folder: string) {
    stack.created(key)
    remember(machine, folder)
  }
  function pane(p: Pane, item?: string) {
    if (route.to === 'lane') push({ ...route, pane: p, item })
  }
  function back() {
    Keyboard.dismiss()
    if (
      route.to === 'lane' &&
      route.pane === 'Chat' &&
      stack.previous?.to === 'tabs' &&
      tab === 'Home'
    )
      filter(data.lanes.find((l) => l.key === route.key)?.machineId)
    stack.pop()
  }
  useHint(hint, data, open, pick, inbox)
  useHardwareBack(route.to !== 'tabs', back)
  return {
    route,
    tab,
    scope,
    library,
    filter,
    pick,
    setLibrary,
    open,
    start,
    created,
    pane,
    back,
    query,
    setQuery,
    search: () => {
      setQuery('')
      push({ to: 'search' })
    },
    inbox,
    review: (key: string, reviewId: string) => push({ to: 'review', key, reviewId }),
    pickFolder: (folder: string) => {
      if (route.to === 'new') replace({ ...route, folder })
    },
  }
}
export type Navigation = ReturnType<typeof useMobileNavigation>

function useHint(
  hint: NavigationHint | null | undefined,
  data: MobileData,
  open: (lane: Lane) => void,
  pick: (tab: Tab) => void,
  inbox: () => void,
) {
  const handled = useRef<typeof hint>(undefined)
  useEffect(() => {
    if (!hint || handled.current === hint) return
    if (hint.inbox) inbox()
    else if (hint.home) pick('Home')
    else {
      const lane = data.lanes.find(
        (l) => l.key === hint.key && data.machines.some((m) => m.online && m.id === l.machineId),
      )
      if (!lane) return
      open(lane)
    }
    handled.current = hint
  }, [data, hint, open, pick, inbox])
}
