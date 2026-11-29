// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ComposerDraftRecord, RecoveredDrafts as RecoveredList } from '@shared/models'
import {
  createFakePhosphor,
  installFakePhosphor,
} from '../../../../../apps/desktop/test/renderer/helpers/fakePhosphor'
import { DESKTOP_PLATFORM, PlatformProvider, WIDE_BROWSER_PLATFORM } from '@/platform/Platform'
import { clearDraftMemory, useDraftsStore } from '@/stores/drafts'
import { usePromptStore } from '@/stores/prompt'
import { RecoveredDrafts } from './RecoveredDrafts'

const HOME = 'home:host:mac/machine'
const restored: ComposerDraftRecord = { key: HOME, text: 'old idea', attachments: [], updatedAt: 1 }
let list: RecoveredList
const action = vi.fn()
const setDraft = vi.fn()
const writeBlob = vi.fn()
let restore: () => void
let fake: ReturnType<typeof createFakePhosphor>
let root: ReturnType<typeof createRoot>
let el: HTMLDivElement
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  list = {
    homeKey: HOME,
    drafts: [
      { id: 'a', folder: 'repo', firstLine: 'old idea', updatedAt: 1 },
      { id: 'b', folder: 'web', firstLine: 'second', updatedAt: 2 },
    ],
  }
  action.mockReset()
  setDraft.mockReset().mockResolvedValue(undefined)
  writeBlob.mockReset().mockResolvedValue(true)
  fake = createFakePhosphor({
    'app:recoveredDrafts': () => list,
    'app:recoveredDraftAction': action,
    'app:setDraft': setDraft,
    'app:writeDraftBlob': writeBlob,
    'app:readDraftBlob': async () => 'aGVsbG8=',
  })
  restore = installFakePhosphor(fake)
  el = document.createElement('div')
  root = createRoot(el)
})
afterEach(() => {
  act(() => root.unmount())
  restore()
  fake.dispose()
  clearDraftMemory()
  usePromptStore.setState({ requests: [] })
  vi.unstubAllGlobals()
})
async function show(browser = false) {
  await act(async () =>
    root.render(
      <PlatformProvider value={browser ? WIDE_BROWSER_PLATFORM : DESKTOP_PLATFORM}>
        <RecoveredDrafts />
      </PlatformProvider>,
    ),
  )
}
const button = (label: string, row = 0) =>
  [...el.querySelectorAll('button')].filter((b) => b.textContent === label)[row]!

it('lists recovered drafts by folder and first line, and only where device prefs exist', async () => {
  await show()
  expect(el.textContent).toContain('Recovered drafts (2)')
  expect(el.textContent).toContain('repo')
  expect(el.textContent).toContain('old idea')
  await show(true)
  expect(el.textContent).toBe('')
})

it('restore copies into the home composer through its own save; the row then offers removal', async () => {
  useDraftsStore.setState({
    hydrated: true,
    drafts: { [HOME]: { text: 'typing', attachments: [] } },
  })
  await show()
  await act(async () => button('Restore').click())
  expect(el.textContent).toContain('Clear the composer first')
  expect(action).not.toHaveBeenCalled()
  useDraftsStore.setState({ drafts: {} })
  action.mockResolvedValue({ ok: true, key: HOME, draft: restored })
  await act(async () => button('Restore').click())
  expect(action).toHaveBeenCalledTimes(1)
  expect(action).toHaveBeenCalledWith({ id: 'a', action: 'restore' })
  expect(useDraftsStore.getState().get(HOME).text).toBe('old idea')
  expect(useDraftsStore.getState().revisions[HOME]).toBeGreaterThan(0)
  expect(el.textContent).toContain('Recovered drafts (2)')
  expect(el.textContent).toContain('Restored')
  action.mockResolvedValue({ ok: true })
  await act(async () => button('Remove from list').click())
  expect(action).toHaveBeenLastCalledWith({ id: 'a', action: 'discard' })
})

it('discard asks first, and the section goes once the list is empty', async () => {
  list = { ...list, drafts: list.drafts.slice(0, 1) }
  action.mockResolvedValue({ ok: true })
  await show()
  await act(async () => button('Discard').click())
  const request = usePromptStore.getState().requests[0]!
  expect(request.kind).toBe('choice')
  list = { ...list, drafts: [] }
  await act(async () => usePromptStore.getState().dismiss(request, 'discard'))
  expect(action).toHaveBeenCalledWith({ id: 'a', action: 'discard' })
  expect(el.textContent).toBe('')
})

it('typing while Restore loads wins: refused, and the record is kept', async () => {
  useDraftsStore.setState({ hydrated: true, drafts: {} })
  action.mockImplementation(async ({ action: kind }: { action: string }) => {
    if (kind !== 'restore') return { ok: true }
    useDraftsStore.getState().setText(HOME, 'typed meanwhile')
    return { ok: true, key: HOME, draft: restored }
  })
  await show()
  await act(async () => button('Restore').click())
  expect(useDraftsStore.getState().get(HOME).text).toBe('typed meanwhile')
  expect(el.textContent).toContain('Clear the composer first')
  expect(el.textContent).not.toContain('Restored')
})

const withImage: ComposerDraftRecord = {
  ...restored,
  attachments: [{ kind: 'image', name: 'a.png', size: 5, blobId: 'blob-aaaaaaaa' }],
}

it('Remove from list appears only once the copy saved with every image', async () => {
  useDraftsStore.setState({ hydrated: true, drafts: {} })
  action.mockResolvedValue({ ok: true, key: HOME, draft: withImage })
  let saved: () => void = () => {}
  setDraft.mockImplementation(() => new Promise<void>((resolve) => (saved = resolve)))
  await show()
  await act(async () => {
    button('Restore').click()
    await new Promise((resolve) => setTimeout(resolve, 10))
  })
  expect(el.textContent).toContain('Restored')
  expect(el.textContent).not.toContain('Remove from list')
  await act(async () => {
    saved()
    await new Promise((resolve) => setTimeout(resolve, 10))
  })
  expect(setDraft).toHaveBeenCalledWith(
    expect.objectContaining({
      key: HOME,
      attachments: [expect.objectContaining({ kind: 'image' })],
    }),
  )
  expect(el.textContent).toContain('Remove from list')
})

it('a copy whose image the blob cap refuses offers Restore again, not Remove', async () => {
  useDraftsStore.setState({ hydrated: true, drafts: {} })
  action.mockResolvedValue({ ok: true, key: HOME, draft: withImage })
  writeBlob.mockResolvedValue(false)
  await show()
  await act(async () => button('Restore').click())
  expect(el.textContent).not.toContain('Remove from list')
  expect(el.textContent).not.toContain('Restored')
  expect(button('Restore')).toBeTruthy()
})

it('a source image that cannot be loaded: says so, keeps Restore and never offers Remove', async () => {
  useDraftsStore.setState({ hydrated: true, drafts: {} })
  action.mockResolvedValue({ ok: true, key: HOME, draft: withImage })
  fake.dispose()
  restore()
  fake = createFakePhosphor({
    'app:recoveredDrafts': () => list,
    'app:recoveredDraftAction': action,
    'app:setDraft': setDraft,
    'app:writeDraftBlob': writeBlob,
    'app:readDraftBlob': async () => null,
  })
  restore = installFakePhosphor(fake)
  await show()
  await act(async () => {
    button('Restore').click()
    await new Promise((resolve) => setTimeout(resolve, 10))
  })
  expect(el.textContent).toContain('Some images couldn’t be loaded')
  expect(el.textContent).not.toContain('Remove from list')
  expect(el.textContent).not.toContain('Restored')
  expect(button('Restore')).toBeTruthy()
  expect(setDraft).not.toHaveBeenCalled()
})
