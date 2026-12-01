import { useState, type ReactNode } from 'react'
import type { LocalMachineAction, LocalMachineStatus } from '@phosphor/shared/ipc'
import { Button, SectionTitle } from '@/components/form'
import { useOpAction } from '@/features/agent-control/useOpRead'
import { holdUpdatePage } from '@/features/updates/machineUpdateState'
import { useAboutInfo } from '@/features/updates/useAboutInfo'
import { useMachineUpdatesStore } from '@/stores/machineUpdates'
import { useLocalServiceStatus } from '@/features/updates/useLocalServiceStatus'
import { usePlatform } from '@/platform/Platform'
import { localServiceId } from '@/stores/localServiceScope'
import { useRemoteLanesStore } from '@/stores/remoteLanes'
import {
  migrationView,
  readyView,
  recoveryView,
  type ServiceCardButton,
  type ServiceCardView,
} from './localServiceCard'
import { ServiceStatusCard, serviceVersions } from './ServiceStatusCard'

function OwnerKeyRow({
  access,
  button,
}: {
  access: NonNullable<LocalMachineStatus['ownerKeyAccess']>
  button: (b: ServiceCardButton) => ReactNode
}) {
  return (
    <>
      <p role="status">
        {access === 'checking'
          ? 'Phosphor is opening the key for its local service. If your system asks for approval, respond in its own dialog, not in Phosphor.'
          : 'Phosphor couldn’t open the key for its local service. An earlier version saved it in your Keychain or keyring. Check that it’s available, then retry.'}
      </p>
      {access === 'unavailable' &&
        button({ kind: 'action', action: 'retry-owner-key', label: 'Retry key access' })}
    </>
  )
}

/** The last button's answer: its message and, when its fix is a restart, **Restart Phosphor**. */
interface Answer {
  message: string
  restart?: true
}

/** A restart closes Desktop, which tracks a service update in flight: wait for it to settle. */
const RESTART_WAITS = 'Restart Phosphor once the service update finishes.'

function useCardButtons(reload: () => void, updateRunning: boolean) {
  const action = useOpAction()
  const [answer, setAnswer] = useState<Answer>()
  const run = (work: () => Promise<Answer | undefined>) =>
    action.run(async () => {
      setAnswer(undefined)
      setAnswer(await work())
      reload()
    })
  const machineAction = (name: LocalMachineAction) =>
    run(async () => {
      const result = await window.phosphor.invoke('app:localMachineAction', name)
      const message = result.message ?? (result.ok ? '' : 'The service refused the action.')
      return { message, ...(result.restart ? { restart: true as const } : {}) }
    })
  const relaunch = () =>
    run(async () => {
      const result = await window.phosphor.invoke('app:relaunch')
      // A cancelled quit leaves the restart as the fix: keep its button.
      return result.message ? { message: result.message, restart: true } : undefined
    })
  const reconnect = () =>
    run(async () => {
      const id = localServiceId(useRemoteLanesStore.getState().hosts)
      if (id) await window.phosphor.invoke('hosts:reconnect', id)
      return undefined
    })
  const button = (b: ServiceCardButton): ReactNode => {
    const [key, label, onClick] =
      b.kind === 'action'
        ? [b.action, b.label, () => machineAction(b.action)]
        : b.kind === 'restart'
          ? ['restart', 'Restart Phosphor', relaunch]
          : ['reconnect', 'Retry', reconnect]
    const restarts =
      b.kind === 'restart' || (b.kind === 'action' && b.action === 'restart-to-finish')
    const held = restarts && updateRunning
    return (
      <Button
        key={key}
        disabled={action.busy || held}
        tooltip={held ? RESTART_WAITS : undefined}
        onClick={onClick}
      >
        {label}
      </Button>
    )
  }
  const error = action.error ?? ''
  return { button, answer, error }
}

/** While the system store opens the service key, the card says only that. */
const KEY_VIEW: ServiceCardView = {
  tone: 'working',
  headline: 'Opening the Phosphor service key',
  why: [],
  buttons: [],
}

function useCardView(machine: string, status: LocalMachineStatus | undefined) {
  const updating = useMachineUpdatesStore(
    (s) =>
      holdUpdatePage(s.byMachine[machine]?.run) || s.byMachine[machine]?.run?.finish === 'not-back',
  )
  if (!status) return { updating, view: null, extra: null }
  const recovery = status.mode === 'daemon' && status.service !== 'ready' && !status.blocked
  const migration = migrationView(status)
  const recoveryPart = recovery && !updating ? recoveryView(status) : null
  const ready = status.mode === 'daemon' && status.service === 'ready' ? readyView() : null
  const found = updating ? null : (migration ?? recoveryPart ?? ready)
  const view = found ?? (status.ownerKeyAccess ? KEY_VIEW : null)
  return { updating, view, extra: migration && recoveryPart }
}

function ServiceCard({ machine, children }: { machine: string; children?: ReactNode }) {
  const { status, error, reload } = useLocalServiceStatus()
  const { updating, view, extra } = useCardView(machine, status)
  const latest = useMachineUpdatesStore((s) => s.byMachine[machine]?.offer?.version)
  // The Software row's own test for an update in flight.
  const updateRunning = useMachineUpdatesStore((s) => {
    const run = s.byMachine[machine]?.run
    return !!run && !run.settled
  })
  const { appInfo } = usePlatform()
  const about = useAboutInfo(appInfo)
  const desktop = !appInfo
    ? undefined
    : about === 'unknown'
      ? 'Unknown'
      : (about?.appVersion ?? null)
  const { button, answer, error: actionError } = useCardButtons(reload, updateRunning)
  const message = actionError || answer?.message
  const keyAccess = status?.ownerKeyAccess
  const rest = <>{(machine !== 'local' || status?.mode === 'in-app') && children}</>
  if (!view && (updating || (!error && !message))) return rest
  const viewRestarts = !!view?.buttons.some((b) => b.kind === 'restart')
  const answerRow = message && (
    <div className="flex flex-wrap items-center gap-2">
      <p role="status">{message}</p>
      {answer?.restart && !actionError && !viewRestarts && button({ kind: 'restart' })}
    </div>
  )
  return (
    <>
      <section aria-label="Phosphor service" className="space-y-2 pb-3">
        <SectionTitle small>Phosphor service</SectionTitle>
        {error && (
          <div role="alert">
            Couldn’t check the Phosphor service: {error} <Button onClick={reload}>Retry</Button>
          </div>
        )}
        {status && view ? (
          <ServiceStatusCard
            view={view}
            extra={extra}
            versions={serviceVersions(status, desktop, latest)}
            button={button}
          >
            {keyAccess && <OwnerKeyRow access={keyAccess} button={button} />}
            {answerRow}
          </ServiceStatusCard>
        ) : (
          answerRow
        )}
      </section>
      {rest}
    </>
  )
}

/** Outside the Host gate: the service controls must remain reachable even before its first ready. */
export function LocalServiceSection({
  machine,
  children,
}: {
  machine: string
  children?: ReactNode
}) {
  const platform = usePlatform()
  const local = useRemoteLanesStore((s) => s.hosts[machine]?.local)
  if (
    !platform.localLanes ||
    (!local && machine !== 'local') ||
    !window.phosphor?.onLocalMachineChanged
  )
    return <>{children}</>
  return <ServiceCard machine={machine}>{children}</ServiceCard>
}
