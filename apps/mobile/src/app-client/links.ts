import { remoteLaneKey } from '@phosphor/shared/remote-host'
import { parseNativeLink } from '../native/deep-links'
import type { MobileData } from '../ui/model'

export function navigationHint(url: string) {
  const link = parseNativeLink(url)
  return link?.kind === 'home'
    ? { home: true as const }
    : link?.kind === 'lane'
      ? { key: remoteLaneKey(link.hostId, link.laneId) }
      : null
}
export function verifiedHint(hint: ReturnType<typeof navigationHint>, data: MobileData) {
  return hint?.home ||
    data.lanes.some(
      (l) => l.key === hint?.key && data.machines.some((m) => m.id === l.machineId && m.online),
    )
    ? hint
    : undefined
}

type Hint = NonNullable<ReturnType<typeof navigationHint>>
interface LinkPorts {
  phase(): string
  scope(): { current(): boolean }
  subscribeAccount(listener: () => void): () => void
  initial(): Promise<string | null | undefined>
  listen(open: (url: string) => void): () => void
  open(hint: Hint, scope: { current(): boolean }): void
}
/** A launch URL may wait for initial restore, never for a later login. New taps supersede it. */
export function bindNavigationLinks(p: LinkPorts) {
  let alive = true,
    warm = false,
    pending: Hint | undefined
  let restoring = p.phase() === 'restoring',
    launch = p.phase() === 'signed-in' ? p.scope() : undefined
  const open = (hint: Hint, scope: { current(): boolean } | undefined) => {
    if (alive && scope?.current()) p.open(hint, scope)
  }
  const account = p.subscribeAccount(() => {
    if (!restoring || p.phase() === 'restoring') return
    restoring = false
    if (p.phase() === 'signed-in') launch = p.scope()
    if (pending) open(pending, launch)
    pending = undefined
  })
  const events = p.listen((url) => {
    const hint = navigationHint(url)
    if (!hint || !alive) return
    warm = true
    if (restoring) pending = hint
    else if (p.phase() === 'signed-in') open(hint, p.scope())
  })
  void p.initial().then(
    (url) => {
      const hint = url && navigationHint(url)
      if (!alive || warm || !hint) return
      if (restoring) pending = hint
      else open(hint, launch)
    },
    () => {},
  )
  return () => {
    alive = false
    account()
    events()
  }
}
