/** Semantic haptics; the UI names what happened, this file picks the feel. */
export type HapticEvent = 'selection' | 'sent' | 'approved' | 'needs-input' | 'failed'

export interface HapticPorts {
  selection(): Promise<void>
  impact(style: 'light' | 'medium'): Promise<void>
  notification(type: 'success' | 'warning' | 'error'): Promise<void>
}

export function createHaptics(ports: HapticPorts, enabled: () => boolean = () => true) {
  return function haptic(event: HapticEvent): void {
    if (!enabled()) return
    const run =
      event === 'selection'
        ? ports.selection()
        : event === 'sent'
          ? ports.impact('light')
          : event === 'approved'
            ? ports.notification('success')
            : event === 'needs-input'
              ? ports.notification('warning')
              : ports.notification('error')
    // Haptics are decoration: an unsupported device or a denied engine changes nothing.
    run.catch(() => undefined)
  }
}
