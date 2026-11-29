import type { HostLaneView } from '@shared/ipc'

type Controller = HostLaneView['control']['controller']

export interface LaneLockCopy {
  /** Who holds the lane, shown in bold before `message`; null when nobody does. */
  holder: string | null
  message: string
  /** The take button, or null when this client cannot take the lane at all. */
  action: {
    label: string
    /** An upfront warning when taking from a connected holder. */
    description?: string
  } | null
}

export const NOBODY_HAS_CONTROL = 'Nobody has control of this lane.'

/**
 * What a reader's locked composer says and offers. Every take is one step.
 * `takenBy` names whoever took the lane from this client.
 */
export function laneLockCopy({
  controller,
  canTake,
  takenBy,
  hint,
}: {
  controller: Controller | undefined
  /** The Host offers control to this client and the lane can change hands. */
  canTake: boolean
  takenBy: string | null
  /** Why this client cannot take the lane, when it cannot. */
  hint?: string
}): LaneLockCopy {
  if (!canTake) return { holder: null, message: hint ?? 'Read-only.', action: null }
  if (!controller) {
    return {
      holder: null,
      message: NOBODY_HAS_CONTROL,
      action: { label: 'Take control' },
    }
  }
  const { connected, label: holder } = controller
  const lost = takenBy === holder
  const label = lost ? 'Take back' : connected ? 'Take over' : 'Take control'
  return {
    holder,
    message: lost
      ? 'took control from you.'
      : `has control · ${connected ? 'connected' : 'disconnected'}`,
    action: connected ? { label, description: `This will make ${holder} read-only.` } : { label },
  }
}
