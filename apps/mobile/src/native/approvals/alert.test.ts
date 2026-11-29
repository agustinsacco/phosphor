import { expect, it, vi } from 'vitest'
import { createAlertReviewUi, type SystemAlert } from './alert'

it('offers Approve only when approvable and answers with the first tap or a dismissal', async () => {
  const alert = vi.fn<SystemAlert>()
  const ui = createAlertReviewUi(alert)
  const approve = ui.ask({ title: 'Phosphor: Stop', message: 'Stop this lane', approvable: true })
  const [title, message, buttons, options] = alert.mock.calls[0]!
  expect([title, message, buttons.map((b) => b.text)]).toEqual([
    'Phosphor: Stop',
    'Stop this lane',
    ['Cancel', 'Deny', 'Approve'],
  ])
  buttons[2]!.onPress!()
  buttons[1]!.onPress!()
  options.onDismiss()
  await expect(approve).resolves.toBe('approve')

  const denyOnly = ui.ask({ title: 'Continue?', message: '', approvable: false })
  const [, , restored, dismissal] = alert.mock.calls[1]!
  expect(restored.map((b) => b.text)).toEqual(['Cancel', 'Deny'])
  dismissal.onDismiss()
  await expect(denyOnly).resolves.toBe('cancel')
})
