// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { dismissTopLayer } from '@phosphor/client-ui/compact'
import { useExtensionUiStore, type PendingDialog } from '@/stores/extensionUi'
import { ExtensionDialogHost } from './ExtensionUiHosts'

/* The phone app's Back cancels an extension's question as Escape does: once. */

vi.mock('@/shell/compact/CompactApp', () => ({ CompactApp: () => null }))
vi.mock('@/features/agent-control/LaneAgentChanges', () => ({ LaneChangesOverlay: () => null }))

it.each(['select', 'confirm', 'input'] as const)(
  'Back cancels a %s dialog once and reports it handled',
  async (method) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    const request = {
      id: `ask-${method}`,
      method,
      title: 'Pick one',
      ...(method === 'select' ? { options: ['a', 'b'] } : {}),
      ...(method === 'confirm' ? { message: 'Sure?' } : {}),
    } as PendingDialog['request']
    const dialog: PendingDialog = { sessionId: 'local-lane', request }
    const resolveDialog = vi.fn()
    useExtensionUiStore.setState({ dialogs: [dialog], resolveDialog })
    const el = document.createElement('div')
    const root = createRoot(el)
    try {
      await act(async () => root.render(<ExtensionDialogHost />))
      expect(document.body.textContent).toContain('Pick one')
      let handled = false
      act(() => {
        handled = dismissTopLayer()
      })
      expect(handled).toBe(true)
      expect(resolveDialog).toHaveBeenCalledTimes(1)
      expect(resolveDialog).toHaveBeenCalledWith(dialog, { cancelled: true })
      // Escape still cancels it, once, through the same stack.
      resolveDialog.mockClear()
      act(() => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      })
      expect(resolveDialog).toHaveBeenCalledTimes(1)
    } finally {
      act(() => root.unmount())
      useExtensionUiStore.setState({ dialogs: [] })
      vi.unstubAllGlobals()
    }
  },
)
