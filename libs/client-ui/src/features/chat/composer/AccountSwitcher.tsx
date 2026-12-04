import { useEffect, useState } from 'react'
import clsx from 'clsx'
import { TooltipButton } from '@/components/Tooltip'
import { compactReset, windowShortTitle } from '@/lib/claudeUsage'
import { Spinner } from '@/components/icons'
import type { MoveTarget } from '@/lib/claudeGateway'
import type { ClaudeSessionAccount } from '@shared/models'
import { errorText } from '@shared/errors'

/**
 * What the switcher says about the account a lane spends, or null where there is
 * nowhere to move it (one account). The one gate and wording for every machine:
 * This Mac reads the account from `claude:sessionAccount`, a Host from its
 * providers settings.
 */
export function accountSwitcherSummary(
  account: ClaudeSessionAccount,
): { summary: string; warn: boolean } | null {
  if (account.total < 2) return null
  const held = account.cooldownUntil !== null
  return {
    warn: held,
    summary: held
      ? account.mode === 'specific'
        ? 'Out of plan allowance, and routing is pinned here — Settings → Extensions → Claude Code.'
        : account.alternative
          ? `Out of plan allowance. New sessions go to ${account.alternative.label}.`
          : 'Out of plan allowance, and every other account is too.'
      : `Spending ${account.email ?? account.label} of ${account.total} accounts.`,
  }
}

/**
 * The one "Switch account" control for a Claude lane, on This Mac and on a Host.
 * Only where accounts come from and how a move is sent differ; each caller
 * passes those in. Targets are read when the picker opens (and, for a Host, once
 * `ready` says the grant to read them is live), never on every popover open.
 */
export function AccountSwitcher(props: {
  summary: string
  warn?: boolean
  /**
   * Why switching is off, or undefined when it is allowed. It hides an open
   * picker's list (Cancel still closes it) rather than closing it, so a Host
   * reconnect after the access grant does not throw away the user's click.
   */
  blocked?: string
  /** Asked before the picker opens; false keeps it closed. */
  beforeOpen?: () => Promise<boolean>
  /** Targets may be read now. Each time this turns true while picking, they are read again. */
  ready?: boolean
  load: () => Promise<MoveTarget[]>
  move: (accountId: string) => Promise<void>
  /** The account routing would pick next, marked in the list. */
  nextId?: string
  where?: string
}): React.JSX.Element {
  const { summary, warn, blocked, beforeOpen, ready = true, load, move, nextId, where } = props
  const { picking, opening, targets, moving, error, open, retry, choose } = useAccountPicker(
    ready,
    load,
    move,
    beforeOpen,
  )

  return (
    <div className="mt-1.5 text-sm">
      <div className="flex items-start justify-between gap-2">
        {/* Wraps rather than truncates: a held summary names where the next lane goes. */}
        <span className={clsx('flex-1 leading-snug', warn ? 'text-warning' : 'text-text-tertiary')}>
          {blocked ?? summary}
        </span>
        <TooltipButton
          onClick={() => void open()}
          disabled={opening || (blocked !== undefined && !picking)}
          className="text-accent shrink-0 hover:underline disabled:opacity-50"
          aria-expanded={picking}
        >
          {picking ? 'Cancel' : 'Switch account'}
        </TooltipButton>
      </div>
      {error && <div className="text-danger mt-1 leading-snug">{error}</div>}
      {picking && blocked === undefined && (
        <TargetList
          targets={targets}
          onRetry={retry}
          moving={moving}
          nextId={nextId}
          where={where}
          onChoose={(id) => void choose(id)}
        />
      )}
    </div>
  )
}

/** An account's cached windows and their age; never a fresh read. */
export function TargetUsage({ usage }: { usage: MoveTarget['usage'] }) {
  if (!usage?.windows.length)
    return <span className="text-text-tertiary block text-2xs">No cached usage</span>
  const age = Math.max(0, Math.floor((Date.now() - usage.fetchedAt) / 60_000))
  return (
    <span className="text-text-secondary block text-2xs">
      {usage.windows.map((w, i) => {
        const reset = compactReset(w.resetsAt)
        return (
          <span key={i} className="block">
            {windowShortTitle(w)}: {w.percentUsed}% used{reset ? ` · resets in ${reset}` : ''}
          </span>
        )
      })}
      <span className="text-text-tertiary">
        {usage.stale ? 'Last known · ' : ''}
        {age ? `Checked ${age} min ago` : 'Checked this minute'}
      </span>
    </span>
  )
}

type Loaded = { targets: MoveTarget[] } | { failed: string }

function TargetList(props: {
  targets: Loaded | null
  onRetry: () => void
  moving: string | null
  nextId?: string
  where?: string
  onChoose: (id: string) => void
}): React.JSX.Element {
  const { targets: loaded, onRetry, moving, nextId, where, onChoose } = props
  if (loaded !== null && 'failed' in loaded) {
    return (
      <div className="border-border/60 text-danger mt-1.5 rounded-md border px-2 py-1 leading-snug">
        Could not read the accounts{where ? ` on ${where}` : ''}: {loaded.failed}{' '}
        <TooltipButton onClick={onRetry} className="text-accent hover:underline">
          Retry
        </TooltipButton>
      </div>
    )
  }
  const targets = loaded?.targets ?? null
  return (
    <div className="border-border/60 mt-1.5 space-y-0.5 rounded-md border p-1">
      {targets === null ? (
        <div className="text-text-tertiary flex items-center gap-1.5 px-1 py-0.5">
          <Spinner className="text-text-tertiary" /> Reading accounts
          {where ? ` on ${where}` : ''}…
        </div>
      ) : targets.length === 0 ? (
        <div className="text-text-tertiary px-1 py-0.5">
          No other signed-in Claude account{where ? ` on ${where}` : ''}.
        </div>
      ) : (
        <>
          {targets.map((target) => (
            <TooltipButton
              key={target.id}
              disabled={moving !== null}
              onClick={() => onChoose(target.id)}
              className="hover:bg-bg-secondary flex w-full items-center gap-1.5 rounded px-1.5 py-1 text-left transition-colors disabled:opacity-50"
            >
              {/* Fixed slot so a row does not jump when its spinner appears. */}
              <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center">
                {moving === target.id && <Spinner className="text-accent" />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="text-text block truncate">{target.label}</span>
                <TargetUsage usage={target.usage} />
              </span>
              {target.held && <span className="text-warning shrink-0 text-2xs">held</span>}
              {nextId === target.id && !target.held && (
                <span className="text-text-tertiary shrink-0 text-2xs">next in routing</span>
              )}
            </TooltipButton>
          ))}
          <div className="text-text-tertiary px-1.5 pt-0.5 text-2xs leading-snug">
            Restarts this lane on the chosen account: same session file, one full re-read of the
            thread. In-flight work is interrupted.
          </div>
        </>
      )}
    </div>
  )
}

/**
 * Open/close, lazy target loading and the move in flight, with any error to show.
 * Each open or retry is a new attempt: a result only counts for the attempt that
 * asked, and a failed read stays a failure (never an empty list) until retried
 * or until `ready` comes back, which reads again.
 */
function useAccountPicker(
  ready: boolean,
  load: () => Promise<MoveTarget[]>,
  move: (accountId: string) => Promise<void>,
  beforeOpen?: () => Promise<boolean>,
) {
  const [picking, setPicking] = useState(false)
  const [opening, setOpening] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [loaded, setLoaded] = useState<{ attempt: number; result: Loaded } | null>(null)
  const [moving, setMoving] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!picking || !ready) return
    let cancelled = false
    const settle = (result: Loaded): void => {
      if (!cancelled) setLoaded({ attempt, result })
    }
    load().then(
      (targets) => settle({ targets }),
      (e: unknown) => settle({ failed: errorText(e) }),
    )
    return () => {
      cancelled = true
    }
  }, [picking, ready, attempt, load])

  const open = async (): Promise<void> => {
    setError(null)
    if (picking) return setPicking(false)
    setOpening(true)
    try {
      if (beforeOpen && !(await beforeOpen())) return
    } catch (e) {
      return setError(errorText(e))
    } finally {
      setOpening(false)
    }
    setAttempt((n) => n + 1)
    setPicking(true)
  }

  const choose = async (id: string): Promise<void> => {
    setMoving(id)
    setError(null)
    try {
      await move(id)
      setPicking(false)
    } catch (e) {
      setError(errorText(e))
    } finally {
      setMoving(null)
    }
  }

  const targets = loaded?.attempt === attempt ? loaded.result : null
  const retry = (): void => setAttempt((n) => n + 1)
  return { picking, opening, targets, moving, error, open, retry, choose }
}
