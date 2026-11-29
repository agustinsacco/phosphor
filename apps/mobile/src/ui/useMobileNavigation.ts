import { useEffect, useState } from 'react'
import { BackHandler, Keyboard } from 'react-native'
import type { Tab } from './icons'
import type { Pane } from './LaneScreen'
import { startingMachine, type Lane, type LibraryPage, type MobileData } from './model'

type Route =
  | { to: 'tabs' }
  | { to: 'lane'; key: string; pane: Pane }
  | { to: 'new'; machine?: string; folder?: string }
export function useMobileNavigation(data: MobileData) {
  const [route, setRoute] = useState<Route>({ to: 'tabs' })
  const [tab, setTab] = useState<Tab>('Home')
  const [scope, setScope] = useState<string>()
  const [last, setLast] = useState<string>()
  const [folders, setFolders] = useState(new Map<string, string>())
  const [library, setLibrary] = useState<LibraryPage>('Skills')
  function filter(id?: string) {
    setScope(id)
    if (id) setLast(id)
    setTab('Home')
  }
  function pick(t: Tab) {
    if (t === 'Home' && tab === t) filter()
    setTab(t)
  }
  function remember(machine: string, folder: string) {
    setLast(machine)
    setFolders((prev) => new Map(prev).set(machine, folder))
  }
  function open(l: Lane) {
    remember(l.machineId, l.folderId)
    setRoute({ to: 'lane', key: l.key, pane: 'Chat' })
  }
  function start(id?: string) {
    const m = startingMachine(data.machines, id ?? (tab === 'Home' ? scope : undefined) ?? last)
    setRoute({ to: 'new', machine: m?.id, folder: m && (folders.get(m.id) ?? m.folders[0]?.id) })
  }
  function created(key: string, machine: string, folder: string) {
    // A slow creation must not pull someone back from another screen or folder.
    setRoute((r) => (r === route ? { to: 'lane', key, pane: 'Chat' } : r))
    remember(machine, folder)
  }
  function pane(p: Pane) {
    if (route.to === 'lane') {
      Keyboard.dismiss()
      setRoute({ ...route, pane: p })
    }
  }
  function back() {
    Keyboard.dismiss()
    if (route.to === 'lane' && route.pane !== 'Chat')
      pane(route.pane === 'Changes' ? 'Details' : 'Chat')
    else {
      if (route.to === 'lane') filter(data.lanes.find((l) => l.key === route.key)?.machineId)
      setRoute({ to: 'tabs' })
    }
  }
  useEffect(() => {
    if (route.to === 'tabs') return
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      back()
      return true
    })
    return () => subscription.remove()
  })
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
    pickFolder: (folder: string) => {
      if (route.to === 'new') setRoute({ ...route, folder })
    },
  }
}
export type Navigation = ReturnType<typeof useMobileNavigation>
