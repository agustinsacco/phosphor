import { expect, it, vi } from 'vitest'
import * as compact from '@phosphor/client-ui/compact'
import { dismissTopLayer } from './components/Modal'

/* The phone app's shell reaches the compact client through this entry only. */

vi.mock('./shell/compact/CompactApp', () => ({ CompactApp: () => null }))

it('exports dismissTopLayer for a Back that is not a key', () => {
  expect((compact as Record<string, unknown>).dismissTopLayer).toBe(dismissTopLayer)
})
