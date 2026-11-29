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
