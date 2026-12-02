import { useRemoteLanesStore } from '@/stores/remoteLanes'
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import clsx from 'clsx'
import { useFindTarget } from '@/components/search/findTargets'
import { FeedbackButton } from '@/features/feedback/FeedbackButton'
import { guardHostDrafts } from './machine/machineSettingsDrafts'
import { usePlatform } from '@/platform/Platform'
import { platformIndex, resolveTab, visibleSections } from './settingsIndex'
import { highlightPattern } from './settingsQuery'
import { revealSetting, usePaintMatches } from './settingsHighlight'
import { SettingsSearchField, SettingsSearchResults, useSettingsSearch } from './SettingsSearch'
import { useSettingsMachine } from './SettingsMachineScope'
import { NoMachineNotice } from './machine/NoMachineNotice'
import { SettingsNav } from './SettingsNav'
import { SettingsPanel } from './SettingsPanel'
import { useExtensionTabs } from './sections/extensions/useExtensionTabs'
import { useSettingsUiStore, type SettingsMachine, type SettingsTab } from './settingsUiStore'

/**
 * Settings in every shell: search, the section navigation and the open
 * section. Sections are listed by platform capability alone; frames (the
 * Desktop modal, the browser page) add only their own chrome.
 */
export function SettingsSurface({
  title,
  fallbackMachine,
  asideClassName,
  panelClassName,
  compact = false,
}: {
  /** Shown above the search field when the frame has no title of its own. */
  title?: string
  /** The machine to configure when nothing else picks one (the page's machine). */
  fallbackMachine?: string
  asideClassName?: string
  /** Frame chrome over the panel, e.g. a gutter for a close button over its top edge. */
  panelClassName?: string
  /** A phone's page: the sections wrap above the panel at every width, on the page background. */
  compact?: boolean
}): React.JSX.Element {
  const platform = usePlatform()
  const tab = useSettingsUiStore((s) => s.tab)
  const { choices, machine } = useSettingsMachine(fallbackMachine)
  const kind = machine ? (machine.id === 'local' ? 'local' : 'host') : null
  const extensionTabs = useExtensionTabs(machine?.id ?? null)
  const sections = useMemo(() => visibleSections(platform, kind), [platform, kind])
  const listed = useMemo(() => [...sections, ...extensionTabs], [sections, extensionTabs])
  const available = useMemo(() => new Set(listed.map((t) => t.id)), [listed])
  const index = useSettingsIndex(platform, kind, machine?.id)
  const search = useSettingsSearch(available, index)
  const { query, listing, counts } = search
  const effectiveTab = resolveTab(tab, listed)
  const rootRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const onKeyDown = useSearchShortcut(rootRef, inputRef)
  const panelRef = usePanelFollowsTab(`${machine?.id}/${effectiveTab}`, listing, query)
  const go = guardHostDrafts(kind === 'host' ? (machine?.id ?? null) : null)
  const classes = surfaceClasses(compact, asideClassName, panelClassName)

  return (
    <div
      ref={rootRef}
      data-testid="settings-surface"
      onKeyDown={onKeyDown}
      className={classes.root}
    >
      <aside className={classes.aside}>
        {title && (
          <div className="text-text-tertiary hidden px-2 font-mono text-sm font-semibold uppercase tracking-wider md:block">
            {title}
          </div>
        )}
        <SettingsSearchField search={search} inputRef={inputRef} />
        <SettingsNav
          sections={sections}
          nested={extensionTabs}
          selected={listing ? null : effectiveTab}
          counts={counts}
          choices={choices}
          machine={machine}
          compact={compact}
          onTab={(next: SettingsTab) => go(() => useSettingsUiStore.getState().setTab(next))}
          onMachine={(next: SettingsMachine) =>
            go(() => useSettingsUiStore.getState().setMachine(next))
          }
        />
        {!machine && (platform.machineSettings || platform.localLanes) && <NoMachineNotice />}
        {platform.feedback && <SettingsFooter />}
      </aside>
      <div ref={panelRef} className={classes.panel}>
        {listing ? (
          <SettingsSearchResults search={search} />
        ) : (
          <SettingsPanel tab={effectiveTab} machine={machine} />
        )}
      </div>
    </div>
  )
}

/** The section list beside the panel; on a phone, above it at every width, on the page background. */
function surfaceClasses(
  compact: boolean,
  asideClassName?: string,
  panelClassName?: string,
): { root: string; aside: string; panel: string } {
  return {
    root: clsx(
      'settings-surface flex h-full min-h-0 w-full flex-1 flex-col overflow-hidden',
      !compact && 'md:flex-row',
    ),
    aside: clsx(
      'settings-aside border-border flex shrink-0 flex-col gap-2 border-b',
      compact
        ? 'bg-bg max-h-[52%] w-full overflow-y-auto px-3 pb-2 pt-1'
        : 'bg-bg-secondary/50 px-3 py-3 md:w-60 md:border-b-0 md:border-r md:py-4 md:pr-3',
      asideClassName,
    ),
    panel: clsx(
      'settings-panel relative min-h-0 min-w-0 flex-1 overflow-y-auto px-4 py-4 md:px-7 md:py-6',
      panelClassName,
    ),
  }
}

function SettingsFooter(): React.JSX.Element {
  return (
    <div className="border-border mt-auto border-t px-2 pt-3" data-testid="settings-footer">
      <FeedbackButton />
    </div>
  )
}

/**
 * The panel starts at the top for each section, scrolls to a chosen search
 * result and paints the query over an open section; results carry their own marks.
 */
function usePanelFollowsTab(
  section: string,
  listing: boolean,
  query: string,
): React.RefObject<HTMLDivElement | null> {
  const reveal = useSettingsUiStore((s) => s.reveal)
  const panelRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    panelRef.current?.scrollTo({ top: 0 })
  }, [section, listing])
  useEffect(() => {
    const panel = panelRef.current
    if (reveal && panel && !listing) return revealSetting(panel, reveal.title)
  }, [reveal, listing, section])
  const paintPattern = useMemo(() => (listing ? null : highlightPattern(query)), [listing, query])
  usePaintMatches(panelRef, paintPattern)
  return panelRef
}

/**
 * ⌘F anywhere in settings goes to its search field. Covers focus on nothing in
 * particular; the returned handler covers the fields, which the global
 * shortcut handler leaves alone.
 */
function useSearchShortcut(
  rootRef: React.RefObject<HTMLDivElement | null>,
  inputRef: React.RefObject<HTMLInputElement | null>,
): (event: React.KeyboardEvent) => void {
  const focusSearch = (): void => {
    inputRef.current?.focus()
    inputRef.current?.select()
  }
  useFindTarget(rootRef, focusSearch)
  return (event) => {
    const target = event.target as HTMLElement
    if (event.defaultPrevented || target.closest('.monaco-editor')) return
    if ((event.metaKey || event.ctrlKey) && !event.shiftKey && event.code === 'KeyF') {
      event.preventDefault()
      event.stopPropagation()
      focusSearch()
    }
  }
}

function useSettingsIndex(
  platform: Parameters<typeof platformIndex>[0],
  kind: Parameters<typeof platformIndex>[1],
  id?: string,
) {
  const localService = useRemoteLanesStore((s) => id !== undefined && s.hosts[id]?.local === true)
  const configFiles = useRemoteLanesStore((s) => {
    const h = id ? s.hosts[id] : undefined
    return (
      h?.state === 'ready' &&
      h.ops === true &&
      h.configFiles === true &&
      h.capabilities.includes('sessions.control')
    )
  })
  return useMemo(
    () => platformIndex(platform, kind, configFiles, localService),
    [platform, kind, configFiles, localService],
  )
}
