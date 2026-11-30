import { expect, it, vi } from 'vitest'
import { createReviewSheets } from './review-sheets'

const sheet = (title: string) => ({
  title,
  message: '',
  choices: [{ label: 'Deny', tone: 'deny' as const }],
})

it('holds one sheet; the first answer wins, and dismiss or a new ask cancels the open one', async () => {
  const sheets = createReviewSheets()
  const changed = vi.fn()
  sheets.subscribe(changed)
  const first = sheets.ui.ask(sheet('first'))
  expect(sheets.current()?.sheet.title).toBe('first')
  const open = sheets.current()!
  open.answer(0)
  open.answer('cancel')
  await expect(first).resolves.toBe(0)
  expect(sheets.current()).toBeNull()

  const dismissed = sheets.ui.ask(sheet('second'))
  sheets.ui.dismiss?.()
  await expect(dismissed).resolves.toBe('cancel')

  const replaced = sheets.ui.ask(sheet('third'))
  const latest = sheets.ui.ask(sheet('fourth'))
  await expect(replaced).resolves.toBe('cancel')
  expect(sheets.current()?.sheet.title).toBe('fourth')
  sheets.current()!.answer(0)
  await expect(latest).resolves.toBe(0)
  expect(changed).toHaveBeenCalled()
})
