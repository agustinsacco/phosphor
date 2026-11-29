// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { SandboxedHtml } from '@/components/SandboxedHtml'
import {
  COMPACT_PLATFORM,
  EXPO_PLATFORM,
  EXPO_WIDE_PLATFORM,
  PlatformProvider,
  type Platform,
} from '@/platform/Platform'
import type { Artifact } from '@/stores/artifacts'
import { ArtifactPreview } from './ArtifactPresentation'

/* The phone app shows model HTML and SVG as inert source: no Blob, frame or staging. */

vi.mock('@/stores/settings', () => ({
  useSettingsStore: (selector: (s: unknown) => unknown) => selector({ resolvedTheme: 'dark' }),
}))
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const HTML = '<p onclick="x()">hello</p><script>run()</script>'
const artifact = (type: 'html' | 'svg'): Artifact => ({
  id: 'a',
  title: 'Model page',
  type,
  versions: [],
  updatedAt: 0,
})

async function render(platform: Platform, node: React.ReactNode) {
  const create = vi.fn(() => 'blob:preview')
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: create })
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() })
  const invoke = vi.fn(async () => 'phosphor-artifact://staged')
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('phosphor', { invoke })
  const el = document.createElement('div')
  const root = createRoot(el)
  await act(async () => root.render(<PlatformProvider value={platform}>{node}</PlatformProvider>))
  return { el, create, invoke, unmount: () => act(() => root.unmount()) }
}

it.each([
  ['EXPO_PLATFORM', EXPO_PLATFORM],
  ['EXPO_WIDE_PLATFORM', EXPO_WIDE_PLATFORM],
])('%s renders HTML and SVG artifacts and HTML blocks as escaped source', async (_, platform) => {
  for (const node of [
    <ArtifactPreview artifact={artifact('html')} content={HTML} />,
    <ArtifactPreview artifact={artifact('svg')} content={HTML} />,
    <SandboxedHtml html={HTML} title="Block" />,
  ]) {
    const { el, create, invoke, unmount } = await render(platform, node)
    expect(el.querySelector('iframe')).toBeNull()
    expect(el.querySelector('script, [onclick]')).toBeNull()
    expect(el.textContent).toContain(HTML)
    expect(create).not.toHaveBeenCalled()
    expect(invoke).not.toHaveBeenCalled()
    unmount()
  }
})

it('the browser keeps its static preview', async () => {
  const { el, create, unmount } = await render(
    COMPACT_PLATFORM,
    <ArtifactPreview artifact={artifact('html')} content={HTML} />,
  )
  expect(el.querySelector('iframe')?.getAttribute('sandbox')).toBe('')
  expect(create).toHaveBeenCalled()
  unmount()
})
