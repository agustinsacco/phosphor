import { describe, expect, it, vi } from 'vitest'
import { createApprovalGate, type EnrolledLevel } from './approval'
import { createHaptics } from './haptics'

function gate(options: { level?: EnrolledLevel; success?: boolean; foreground?: boolean[] } = {}) {
  const foreground = [...(options.foreground ?? [true, true])]
  const authenticate = vi.fn(async () => ({ success: options.success ?? true }))
  return {
    authenticate,
    gate: createApprovalGate({
      enrolledLevel: async () => options.level ?? 'biometric-strong',
      authenticate,
      foreground: () => (foreground.length > 1 ? foreground.shift()! : foreground[0]!),
    }),
  }
}

describe('createApprovalGate', () => {
  it('approves only after the system prompt succeeds in the foreground', async () => {
    const { gate: g, authenticate } = gate()
    expect(await g.confirm('git push\n origin')).toBe('approved')
    expect(authenticate).toHaveBeenCalledWith('Approve: git push origin')
    expect(await gate({ success: false }).gate.confirm('x')).toBe('cancelled')
  })

  it('grants nothing to a phone with no passcode, or to a background or lock-screen caller', async () => {
    const none = gate({ level: 'none' })
    expect(await none.gate.confirm('x')).toBe('enrollment-required')
    expect(none.authenticate).not.toHaveBeenCalled()
    expect(await gate({ foreground: [false] }).gate.confirm('x')).toBe('background')
    expect(await gate({ foreground: [true, false] }).gate.confirm('x')).toBe('background')
  })

  it('allows one prompt at a time', async () => {
    const { gate: g } = gate()
    const first = g.confirm('a')
    expect(await g.confirm('b')).toBe('busy')
    expect(await first).toBe('approved')
  })
})

describe('createHaptics', () => {
  it('maps events to feedback, honours the setting and swallows engine failures', async () => {
    const ports = {
      selection: vi.fn(async () => {}),
      impact: vi.fn(async () => {}),
      notification: vi.fn(async () => Promise.reject(new Error('no engine'))),
    }
    let enabled = true
    const haptic = createHaptics(ports, () => enabled)
    haptic('needs-input')
    haptic('sent')
    enabled = false
    haptic('selection')
    expect(ports.notification).toHaveBeenCalledWith('warning')
    expect(ports.impact).toHaveBeenCalledWith('light')
    expect(ports.selection).not.toHaveBeenCalled()
  })
})

it('refuses passcode-only and weak-only enrollment without prompting', async () => {
  for (const level of ['secret', 'biometric-weak'] as const) {
    const { gate: g, authenticate } = gate({ level })
    expect(await g.confirm('x')).toBe('enrollment-required')
    expect(authenticate).not.toHaveBeenCalled()
  }
})
