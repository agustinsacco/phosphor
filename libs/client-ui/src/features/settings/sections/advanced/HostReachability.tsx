import { useEffect, useState } from 'react'
import { Button, Row } from '@/components/form'
import { runAgentOp } from '@/features/agent-control/agentOps'
import { CopyCommand } from '@/features/machines/MachineControls'
import { useMachinesStore } from '@/stores/machines'
import { errorText } from '@shared/errors'
import { useHostSection } from '../../machine/HostSection'
import { hostReachability } from './hostReachabilityView'

type Attempt =
  { kind: 'idle' } | { kind: 'busy' } | { kind: 'done' } | { kind: 'failed'; text: string }

/** How long the note after a publish stays: the address reaches the directory within a heartbeat or two. */
const PUBLISHED_NOTE_MS = 3 * 60_000

/** Whether the machine's other devices can reach it, and the one action that publishes it. */
export function HostReachability(): React.JSX.Element | null {
  const { machine, connection, allowed } = useHostSection()
  // This Mac's socket slot is not its directory id; the enrolled id names its record.
  const recordId = connection?.enrolledHostId ?? machine.id
  const record = useMachinesStore((s) => s.machines.find((m) => m.id === recordId))
  const nowMs = useMachinesStore((s) => s.nowMs)
  const clockOffsetMs = useMachinesStore((s) => s.clockOffsetMs)
  const [attempt, setAttempt] = useState<Attempt>({ kind: 'idle' })
  const view = hostReachability({
    machine: record,
    connection,
    allowed,
    now: (nowMs || Date.now()) + clockOffsetMs,
  })
  // "Published" is a short note while the directory catches up; it never hides the action.
  useEffect(() => {
    if (attempt.kind !== 'done') return
    const timer = setTimeout(() => setAttempt({ kind: 'idle' }), PUBLISHED_NOTE_MS)
    return () => clearTimeout(timer)
  }, [attempt])
  if (!view) return null
  const { reach, canMakeReachable } = view
  const makeReachable = () => {
    setAttempt({ kind: 'busy' })
    runAgentOp(machine.id, 'machine.reach').then(
      () => setAttempt({ kind: 'done' }),
      (error: unknown) => setAttempt({ kind: 'failed', text: errorText(error) }),
    )
  }
  return (
    <section data-testid="settings-host-reachability">
      <Row title="Reachable from other devices" description={reach.detail}>
        <div className="flex flex-wrap items-center gap-3">
          <span className={reach.ok ? 'text-success text-sm' : 'text-warning text-sm'}>
            {reach.short}
          </span>
          {canMakeReachable && (
            <Button variant="primary" disabled={attempt.kind === 'busy'} onClick={makeReachable}>
              {attempt.kind === 'busy' ? 'Making reachable…' : 'Make reachable from other devices'}
            </Button>
          )}
        </div>
      </Row>
      {reach.command && <CopyCommand command={reach.command} />}
      {attempt.kind === 'done' && !reach.ok && (
        <p role="status" className="text-text-secondary text-sm">
          Published. Your other devices can connect within a couple of minutes.
        </p>
      )}
      {attempt.kind === 'failed' && (
        <p role="alert" className="text-danger text-sm">
          {attempt.text}
        </p>
      )}
    </section>
  )
}
