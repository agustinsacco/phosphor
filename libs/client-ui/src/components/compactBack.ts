import { useEffect, useEffectEvent } from 'react'
import { usePlatform } from '@/platform/Platform'

const handlers: (() => void)[] = []

/** A compact detail handles device Back after overlays, before route history. */
export function useCompactBack(open: boolean, onBack: () => void): void {
  const enabled = usePlatform().formFactor === 'compact' && open
  const goBack = useEffectEvent(onBack)
  useEffect(() => {
    if (!enabled) return
    const handler = (): void => goBack()
    handlers.push(handler)
    return () => {
      handlers.splice(handlers.indexOf(handler), 1)
    }
  }, [enabled])
}

export function dismissCompactDetail(): boolean {
  const handler = handlers.at(-1)
  handler?.()
  return !!handler
}
