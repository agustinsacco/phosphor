import { act } from 'react'
import { Platform } from 'react-native'
import { createRoot } from 'test-renderer'
import { ReviewModal } from '../src/native/approvals/ReviewModal'
import { createReviewSheets } from '../src/native/approvals/review-sheets'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

it('shows every option of a four-option select on Android, then closes on the answer', async () => {
  const os = Platform.OS
  Object.defineProperty(Platform, 'OS', { configurable: true, get: () => 'android' })
  const sheets = createReviewSheets()
  const root = createRoot()
  try {
    await act(async () => root.render(<ReviewModal sheets={sheets} />))
    let answer!: Promise<unknown>
    await act(async () => {
      answer = sheets.ui.ask({
        title: 'Which environment?',
        message: 'Deploy target',
        choices: ['Staging', 'Production', 'Preview', 'Skip'].map((label) => ({
          label,
          tone: label === 'Skip' ? ('deny' as const) : ('option' as const),
        })),
      })
    })
    const buttons = () =>
      root.container
        .queryAll((n) => n.props.accessibilityRole === 'button')
        .map((n) => n.props.accessibilityLabel as string)
    expect(Platform.OS).toBe('android')
    expect([...new Set(buttons())]).toEqual(['Staging', 'Production', 'Preview', 'Skip', 'Cancel'])
    const preview = root.container.queryAll((n) => n.props.accessibilityLabel === 'Preview')[0]!
    await act(async () => preview.props.onClick({}))
    await expect(answer).resolves.toBe(2)
    expect(buttons()).toEqual([])
  } finally {
    Object.defineProperty(Platform, 'OS', { configurable: true, get: () => os })
    await act(async () => root.unmount())
  }
})
