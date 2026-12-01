// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { SettingsNav } from './SettingsNav'

let root: ReturnType<typeof createRoot> | undefined
afterEach(() => {
  act(() => root?.unmount())
  vi.unstubAllGlobals()
})

function show(compact: boolean): HTMLElement {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const el = document.createElement('div')
  root = createRoot(el)
  const machine = { id: 'bee', label: 'A very long Host name that would push the tabs away' }
  act(() =>
    root!.render(
      <SettingsNav
        sections={[{ id: 'advanced', label: 'Advanced', scope: 'machine', requires: [] }]}
        nested={[]}
        selected="advanced"
        counts={null}
        choices={[machine, { id: 'local', label: 'This computer' }]}
        machine={machine}
        onTab={() => {}}
        onMachine={() => {}}
        compact={compact}
      />,
    ),
  )
  return el.querySelector('select')!
}

it('gives the Configure selector its own full-width row beside the panel', () => {
  const select = show(false)
  expect(select.className).toContain('md:w-full')
  expect(select.parentElement!.className).toContain('md:flex-col')
})

it('keeps the Configure selector capped in the compact strip, so the tabs stay on screen', () => {
  const select = show(true)
  expect(select.className).toContain('max-w-56')
  expect(select.className).not.toMatch(/md:(w-full|max-w-none)/)
  expect(select.parentElement!.className).not.toContain('md:flex-col')
})
