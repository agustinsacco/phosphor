// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { RolePresets } from './RolePresets'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

it('previews the provider pair, saves only on Apply and keeps the choice after a failed save', async () => {
  const container = document.createElement('div')
  const root = createRoot(container)
  const save = vi
    .fn()
    .mockRejectedValueOnce(new Error('Settings changed'))
    .mockResolvedValueOnce(undefined)
  try {
    await act(async () => root.render(<RolePresets save={save} />))
    const role = container.querySelector('select[aria-label="Subagent role"]') as HTMLSelectElement
    const level = container.querySelector(
      'select[aria-label="Subagent thinking"]',
    ) as HTMLSelectElement
    const change = (select: HTMLSelectElement, value: string) =>
      act(() => {
        select.value = value
        select.dispatchEvent(new Event('change', { bubbles: true }))
      })
    change(role, 'oracle')
    expect(level.value).toBe('high')
    expect(container.textContent).toContain('claude-fable-5-2')
    expect(container.textContent).toContain('gpt-6.2-astra')
    change(level, 'medium')
    expect(save).not.toHaveBeenCalled()
    const apply = () => act(async () => container.querySelector('button')!.click())
    await apply()
    expect(container.textContent).toContain('Settings changed')
    await apply()
    expect(container.textContent).toContain('Saved.')
    expect(save.mock.calls).toEqual([
      [{ role: 'oracle', thinking: 'medium' }],
      [{ role: 'oracle', thinking: 'medium' }],
    ])
  } finally {
    act(() => root.unmount())
  }
})
