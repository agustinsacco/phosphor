/**
 * Approving an agent's command from the phone. Authority comes only from a
 * person in front of an unlocked phone with the app in the foreground who
 * passes the system's biometric prompt now. Nothing is
 * granted to the lock screen, a notification, a Live Activity or a stale
 * prompt: those can only open the app to this check.
 */
export type EnrolledLevel = 'none' | 'secret' | 'biometric-weak' | 'biometric-strong'

export interface LocalAuthPorts {
  enrolledLevel(): Promise<EnrolledLevel>
  authenticate(promptMessage: string): Promise<{ success: boolean }>
  /** True only while the app is in the foreground (AppState `active`). */
  foreground(): boolean
}

export type ApprovalResult =
  | 'approved'
  | 'cancelled'
  /** No enrolled strong biometric. */
  | 'enrollment-required'
  | 'unavailable'
  /** The app was not, or stopped being, in the foreground. */
  | 'background'
  /** Another approval prompt is already up. */
  | 'busy'

export function createApprovalGate(ports: LocalAuthPorts) {
  let pending = false
  return {
    async confirm(action: string): Promise<ApprovalResult> {
      if (pending) return 'busy'
      if (!ports.foreground()) return 'background'
      pending = true
      try {
        const level = await ports.enrolledLevel().catch(() => null)
        if (level === null) return 'unavailable'
        if (level !== 'biometric-strong') return 'enrollment-required'
        const prompt = `Approve: ${action.replace(/\s+/g, ' ').trim().slice(0, 80)}`
        const result = await ports.authenticate(prompt).catch(() => ({ success: false }))
        if (!ports.foreground()) return 'background'
        return result.success ? 'approved' : 'cancelled'
      } finally {
        pending = false
      }
    },
  }
}
