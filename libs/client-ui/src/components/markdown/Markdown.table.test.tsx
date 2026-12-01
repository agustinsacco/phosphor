// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { Markdown } from './Markdown'
import { COMPACT_PLATFORM, DESKTOP_PLATFORM, PlatformProvider } from '@/platform/Platform'

vi.mock('./CodeBlock', () => ({ CodeBlock: () => null, InlineCode: () => null }))
vi.mock('./MermaidBlock', () => ({ MermaidBlock: () => null }))
vi.mock('./ChartBlock', () => ({ ChartBlock: () => null }))
vi.mock('./VegaLiteBlock', () => ({ VegaLiteBlock: () => null }))
vi.mock('./HtmlBlock', () => ({ HtmlBlock: () => null }))

/* A table's copy: a hover toolbar with a pointer, one always-visible sheet button on touch. */

const TABLE = '| File | Severity |\n| --- | --- |\n| a.ts | high |\n| b, c | low |'
const el = document.createElement('div')
const root = createRoot(el)
afterEach(() => act(() => root.render(null)))

function render(compact: boolean): void {
  ;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  act(() =>
    root.render(
      <PlatformProvider value={compact ? COMPACT_PLATFORM : DESKTOP_PLATFORM}>
        <Markdown text={TABLE} />
      </PlatformProvider>,
    ),
  )
}
const buttons = (scope: ParentNode): string[] =>
  [...scope.querySelectorAll('button')].map((b) => b.getAttribute('aria-label') ?? b.textContent!)

it('keeps the hover toolbar on Desktop', () => {
  render(false)
  expect(buttons(el)).toEqual(['Copy MD', 'Copy CSV'])
})

it('offers one Copy table button on a phone, whose sheet copies Markdown or CSV', async () => {
  const writeText = vi.fn(() => Promise.resolve())
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  render(true)
  expect(buttons(el)).toEqual(['Copy table'])
  act(() => el.querySelector<HTMLButtonElement>('button')!.click())
  const sheet = document.querySelector('[role="dialog"][aria-label="Copy table"]')!
  expect(buttons(sheet)).toEqual(['Copy as Markdown', 'Copy as CSV'])
  await act(async () => [...sheet.querySelectorAll('button')][1]!.click())
  expect(writeText).toHaveBeenCalledWith('File,Severity\na.ts,high\n"b, c",low')
  expect(document.querySelector('[role="dialog"]')).toBeNull()
  expect(buttons(el)).toEqual(['Table copied'])
})
