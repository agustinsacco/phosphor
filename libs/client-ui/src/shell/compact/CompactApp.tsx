import { useMachineUpdateObserver } from '@/features/updates/watchMachineUpdates'
import { useEffect, useState } from 'react'
import { ContextMenuHost } from '@/components/ContextMenu'
import { LoadingScreen } from '@/app/LoadingScreen'
import {
  PlatformProvider,
  COMPACT_PLATFORM,
  WIDE_BROWSER_PLATFORM,
  type Platform,
} from '@/platform/Platform'
import { NavigationProvider } from '@/navigation/Navigation'
import { useAccount } from '@/features/settings/useAccount'
import { attachMachinesListener } from '@/stores/machines'
import { attachRemoteLanesListener } from '@/stores/remoteLanes'
import { attachPiCommandsListener } from '@/stores/sessions'
import { attachPrTransitions } from '@/stores/prTransitions'
import { useSettingsStore } from '@/stores/settings'
import { loadBundledFonts } from '@/lib/fonts'
import { TooltipProvider } from '@/components/Tooltip'
import { PromptHost } from '@/components/PromptHost'
import { ExtensionDialogHost, ToastHost } from '@/features/extension-ui/ExtensionUiHosts'
import { LaneMoveOverlay } from '@/features/sessions/SessionRecoveryModals'
import { CompactSignIn } from './CompactSignIn'
import { clearCompactUi, waitForCompactCleanup } from './compactLifecycle'
import { useBrowserNavigation, useLaneCreateRoute } from './useBrowserNavigation'
import { useCompactViewport } from './useCompactViewport'
import { BrowserShell } from './BrowserShell'
import { useInstallApp } from './useInstallApp'

/** The shell's platform at each width. */
export interface CompactPlatforms {
  compact: Platform
  wide: Platform
}
const BROWSER_PLATFORMS: CompactPlatforms = {
  compact: COMPACT_PLATFORM,
  wide: WIDE_BROWSER_PLATFORM,
}

/**
 * Mount only after the real browser adapter has been installed and started. The browser's
 * platforms are the default; the phone app passes its own (`EXPO_PLATFORM`, `EXPO_WIDE_PLATFORM`).
 */
export function CompactApp({
  platforms = BROWSER_PLATFORMS,
}: {
  platforms?: CompactPlatforms
}): React.JSX.Element {
  // Browser-owned installation outlives tabs, route changes and account transitions.
  useInstallApp()
  const formFactor = useCompactViewport()
  const account = useAccount()
  const appearance = useClientAppearance()
  const signedIn = account.view?.account.status === 'signed-in'
  return (
    <PlatformProvider value={formFactor === 'compact' ? platforms.compact : platforms.wide}>
      <TooltipProvider>
        {appearance !== 'ready' ? (
          <LoadingScreen
            message="Preparing your workspace…"
            error={appearance === 'error' ? 'Couldn’t load your preferences.' : undefined}
            onRetry={() => window.location.reload()}
          />
        ) : signedIn ? (
          <AuthenticatedCompact
            key={
              account.view?.account.status === 'signed-in'
                ? JSON.stringify([account.generation, account.view.account.user])
                : ''
            }
          />
        ) : (
          <CompactSignIn view={account.view} error={account.error} />
        )}
      </TooltipProvider>
    </PlatformProvider>
  )
}

/** Match native startup: settle font metrics and preferences before feature views mount. */
function useClientAppearance(): 'loading' | 'ready' | 'error' {
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading')
  useEffect(() => {
    let active = true
    void Promise.all([loadBundledFonts(), useSettingsStore.getState().hydrate()]).then(
      () => {
        if (active) setState('ready')
      },
      () => {
        if (active) setState('error')
      },
    )
    return () => {
      active = false
    }
  }, [])
  return state
}

function AuthenticatedCompact(): React.JSX.Element {
  useMachineUpdateObserver()
  const navigation = useBrowserNavigation()
  useLaneCreateRoute(navigation)
  const [ready, setReady] = useState(false)
  useEffect(() => {
    let active = true
    let detach: (() => void) | undefined
    void waitForCompactCleanup().then(() => {
      if (!active) return
      const offMachines = attachMachinesListener()
      const offLanes = attachRemoteLanesListener()
      const offCommands = attachPiCommandsListener()
      // PR change notices for Host lanes: the toast, the drawer and, hidden, the worker.
      const offPrs = attachPrTransitions()
      detach = () => {
        offPrs()
        offCommands()
        offLanes()
        offMachines()
      }
      setReady(true)
    })
    return () => {
      active = false
      detach?.()
      clearCompactUi()
    }
  }, [])
  if (!ready) return <LoadingScreen message="Connecting to your machines…" />
  return (
    <NavigationProvider value={navigation}>
      <BrowserShell pending={navigation.pending} />
      <ContextMenuHost />
      <ExtensionDialogHost />
      <PromptHost />
      <ToastHost />
      <LaneMoveOverlay />
    </NavigationProvider>
  )
}
