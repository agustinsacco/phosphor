import clsx from 'clsx'
import { TooltipButton } from '@/components/Tooltip'
import { MachineDot } from '@/features/sessions/machineIdentity'
import { useNavigation } from '@/navigation/Navigation'
import { usePlatform } from '@/platform/Platform'
import { useMachinesStore } from '@/stores/machines'
import { connectionLabel, useRemoteLanesStore } from '@/stores/remoteLanes'

/**
 * The phone's machine scope for Home: every machine, or one. It writes the same URL scope
 * as the wide browser's "Lanes on" switcher, which a wide browser shows instead.
 */
export function MachineScopeChips({ machine }: { machine?: string }): React.JSX.Element | null {
  const { navigate } = useNavigation()
  const compact = usePlatform().formFactor === 'compact'
  const machines = useMachinesStore((s) => s.machines)
  const hosts = useRemoteLanesStore((s) => s.hosts)
  if (!compact || (machines.length < 2 && !machine)) return null
  const chip = (id: string | undefined, label: React.ReactNode, name?: string) => (
    <TooltipButton
      key={id ?? 'all'}
      tooltip={false}
      aria-label={name}
      aria-pressed={machine === id}
      className={clsx('machine-chip', machine === id && 'machine-chip-on')}
      onClick={() => navigate({ to: 'lanes', ...(id ? { machine: id } : {}) })}
    >
      {label}
    </TooltipButton>
  )
  return (
    <div className="machine-scope">
      <div role="group" aria-label="Lanes on" className="machine-chips">
        {chip(undefined, 'All machines')}
        {machines.map((m) =>
          chip(
            m.id,
            <>
              <MachineDot state={hosts[m.id]?.state} />
              <span className="truncate">{m.label}</span>
            </>,
            `${m.label}, ${connectionLabel(hosts[m.id]?.state)}`,
          ),
        )}
      </div>
    </div>
  )
}
