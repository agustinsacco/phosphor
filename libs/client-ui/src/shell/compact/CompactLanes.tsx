import type { HostConnectionView } from '@shared/ipc'
import { useMachinesStore } from '@/stores/machines'
import { WaitingNote } from '@/components/Waiting'
import {
  useRemoteLanesStore,
  connectingTo,
  connectionLabel,
  hostReconnecting,
} from '@/stores/remoteLanes'
import { RemoteHostLanes } from '@/features/sessions/RemoteHostLanes'
import { LaneCreateRows } from '@/features/sessions/LaneCreateRows'
import { WorkspaceGroupSkeletons } from '@/features/sessions/SidebarPrimitives'
import { PageShell } from '@/components/PageShell'
import { useNavigation } from '@/navigation/Navigation'
import { ChevronIcon } from '@/components/icons'
import { TooltipButton } from '@/components/Tooltip'
import { PageBody } from '@/components/PageBody'
import '@/features/home/remoteStart.css'
import { Button } from '@/components/form'
import { UpdatesFooter } from '@/features/updates/UpdatesFooter'
import { usePlatform } from '@/platform/Platform'
import { NewLaneAction } from './NewLaneAction'
import { PaletteButton } from '@/components/PaletteButton'
import { MachineScopeChips } from './MachineScopeChips'

/** The browser's lane list for one machine, or every machine's lists: Desktop's sidebar lists. */
export function CompactLanes({ machine }: { machine?: string }): React.JSX.Element {
  const machines = useMachinesStore((s) => s.machines)
  const hosts = useRemoteLanesStore((s) => s.hosts)
  const selected = machines.filter((m) => !machine || m.id === machine)
  // A phone has no sidebar footer: its machine update row sits under the machine scope.
  const compact = usePlatform().formFactor === 'compact'
  return (
    <PageShell
      title="Lanes"
      dismissible={false}
      actions={
        compact && machine ? (
          <>
            <PaletteButton />
            <NewLaneAction />
          </>
        ) : undefined
      }
    >
      <MachineScopeChips machine={machine} />
      <PageBody>
        {compact && <UpdatesFooter />}
        <section className="space-y-4" aria-label="Lanes">
          <LaneListNotices empty={selected.length === 0} machine={machine} />
          {selected.map((machine) => (
            <MachineLaneList key={machine.id} machine={machine} host={hosts[machine.id]} />
          ))}
        </section>
      </PageBody>
    </PageShell>
  )
}

/** Loading, refresh failures and an empty account: the same words over every lane list. */
export function LaneListNotices({
  empty,
  machine,
}: {
  empty: boolean
  machine?: string
}): React.JSX.Element {
  const loading = useMachinesStore((s) => s.loading)
  const error = useMachinesStore((s) => s.error)
  const snapshotStatus = useRemoteLanesStore((s) => s.snapshotStatus)
  return (
    <>
      {loading && <p role="status">Loading machines…</p>}
      {!machine && <OfflineMachines />}
      {snapshotStatus === 'error' && (
        <p role="alert">
          Host status could not be refreshed. These are last-known lanes; reconnect from Machines.
        </p>
      )}
      {error && (
        <p role="alert">
          Could not refresh machines.{' '}
          <Button onClick={() => void useMachinesStore.getState().refresh()}>Retry</Button>
        </p>
      )}
      {!loading && !error && empty && (
        <p>
          {machine
            ? 'This machine is no longer available.'
            : 'No machines yet. Add a Host from Machines.'}
        </p>
      )}
    </>
  )
}

/** Over every machine's lanes: a machine down since the last snapshot is named, not dropped. */
function OfflineMachines(): React.JSX.Element | null {
  const compact = usePlatform().formFactor === 'compact'
  const { navigate } = useNavigation()
  const machines = useMachinesStore((s) => s.machines)
  const hosts = useRemoteLanesStore((s) => (s.snapshotStatus === 'ready' ? s.hosts : null))
  const offline = machines.filter(({ id }) => {
    const state = hosts?.[id]?.state
    return !!state && state !== 'ready' && !hostReconnecting(state)
  })
  if (offline.length === 0) return null
  if (compact)
    return (
      <TooltipButton
        className="offline-machines-summary"
        tooltip={false}
        onClick={() => navigate({ to: 'page', page: 'machines' })}
      >
        {offline.length} {offline.length === 1 ? 'machine' : 'machines'} offline
        <ChevronIcon size={12} aria-hidden />
      </TooltipButton>
    )
  const down = offline.map((m) => m.label).join(', ')
  return (
    <p role="status">
      {down} {down.includes(', ') ? 'are' : 'is'} not connected.{' '}
      {down.includes(', ') ? 'Their' : 'Its'} lanes and requests may need you.
    </p>
  )
}

function MachineLaneList({
  machine,
  host,
}: {
  machine: { id: string; label: string }
  host?: HostConnectionView
}): React.JSX.Element {
  // While the Host retries, its last-known lanes stay listed; their rows hold actions until ready.
  const readable =
    !!host &&
    (host.state === 'ready' || hostReconnecting(host.state)) &&
    host.capabilities.includes('sessions.read')
  const lanes = readable ? host.lanes : []
  const compact = usePlatform().formFactor === 'compact'
  // Before the first snapshot the Host is unknown, not down: skeletons, as in the sidebar.
  const firstLoad = useRemoteLanesStore((s) => !host && s.snapshotStatus === 'loading')
  return (
    <section key={machine.id} className="space-y-3">
      <h2 className="font-semibold">
        {machine.label} · {connectionLabel(host?.state)}
      </h2>
      {/* A phone says it once, under its header (CompactReconnecting). */}
      {hostReconnecting(host?.state) && !compact && (
        <WaitingNote>{connectingTo(machine.id, host?.state)}</WaitingNote>
      )}
      {firstLoad ? (
        <WorkspaceGroupSkeletons />
      ) : !readable ? (
        <>
          {/* Placeholders left here stay reachable, as Desktop's This Mac fallback keeps them. */}
          <LaneCreateRows hostId={machine.id} unlisted />
          {!hostReconnecting(host?.state) && (
            <p role="status">
              {host?.state === 'ready'
                ? 'Lane reading is unavailable on this Host.'
                : 'Machine not connected. Its lanes may need attention.'}
            </p>
          )}
        </>
      ) : lanes.length === 0 && host.repositories.length === 0 && host.state !== 'ready' ? (
        <p>No lanes yet.</p>
      ) : (
        <RemoteHostLanes
          hostId={machine.id}
          repositories={host.repositories}
          lanes={lanes}
          density="page"
        />
      )}
    </section>
  )
}
