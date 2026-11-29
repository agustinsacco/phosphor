import { beforeEach, expect, it, vi } from 'vitest'
import type { ComposerDraftRecord } from '@shared/models'
import {
  actOnRecoveredDraft,
  listRecoveredDrafts,
  mergeRecovered,
  type RecoveredDraftDeps,
} from './recovered-drafts'

const HOME = 'home:host:mac/machine'
const record = (key: string, text: string, blobId: string): ComposerDraftRecord => ({
  key,
  text,
  updatedAt: 1,
  workspacePath: '/Users/me/repo',
  attachments: [{ kind: 'image', name: 'a.png', size: 1, blobId }],
})

let recovered: ComposerDraftRecord[]
let drafts: Record<string, ComposerDraftRecord>
let deps: RecoveredDraftDeps
beforeEach(() => {
  recovered = [
    record('home:/Users/me/repo', 'first line\nmore', 'blob-aaaaaaaa'),
    record('session:/x.jsonl', 'other', 'blob-bbbbbbbb'),
  ]
  drafts = {}
  deps = {
    getRecovered: () => recovered,
    setRecovered: (list) => {
      recovered = list
    },
    getDrafts: () => drafts,
    setDraft: (draft) => {
      drafts = { ...drafts, [draft.key]: draft }
      return []
    },
    deleteBlobs: vi.fn(async () => {}),
    homeKey: () => HOME,
    now: () => 99,
  }
})

it('lists each recovered draft by folder and first line, with This Mac’s home key', () => {
  const list = listRecoveredDrafts(deps)
  expect(list.homeKey).toBe(HOME)
  expect(list.drafts.map((d) => [d.folder, d.firstLine])).toEqual([
    ['repo', 'first line'],
    ['repo', 'other'],
  ])
  expect(new Set(list.drafts.map((d) => d.id)).size).toBe(2)
})

it('restore copies the draft, stamped now, into This Mac’s empty home; finishing removes the record', async () => {
  const id = listRecoveredDrafts(deps).drafts[0]!.id
  const result = await actOnRecoveredDraft(deps, { id, action: 'restore' })
  expect(result).toMatchObject({ ok: true, key: HOME, draft: { updatedAt: 99 } })
  expect(drafts[HOME]).toMatchObject({ key: HOME, text: 'first line\nmore', updatedAt: 99 })
  expect(drafts[HOME]!.attachments[0]!.blobId).toBe('blob-aaaaaaaa')
  expect(drafts[HOME]!.workspacePath).toBeUndefined()
  // The record stays until the composer has taken it.
  expect(recovered).toHaveLength(2)
  expect(await actOnRecoveredDraft(deps, { id, action: 'finish-restore' })).toEqual({ ok: true })
  expect(recovered).toHaveLength(1)
  expect(deps.deleteBlobs).not.toHaveBeenCalled()
})

it('a restore the saved drafts do not keep (pruned at the cap) fails and keeps the record', async () => {
  deps.setDraft = (draft) => {
    drafts = { ...drafts, [draft.key]: draft }
    delete drafts[draft.key]
    return []
  }
  const id = listRecoveredDrafts(deps).drafts[0]!.id
  expect(await actOnRecoveredDraft(deps, { id, action: 'restore' })).toMatchObject({ ok: false })
  expect(await actOnRecoveredDraft(deps, { id, action: 'finish-restore' })).toMatchObject({
    ok: false,
  })
  expect(recovered).toHaveLength(2)
})

it('restore refuses while the home composer has text, and keeps the draft', async () => {
  drafts = { [HOME]: { key: HOME, text: 'typing', attachments: [], updatedAt: 2 } }
  const id = listRecoveredDrafts(deps).drafts[0]!.id
  expect(await actOnRecoveredDraft(deps, { id, action: 'restore' })).toEqual({
    ok: false,
    message: 'Clear the composer first.',
  })
  expect(recovered).toHaveLength(2)
})

it('discard removes the draft and only the blobs nothing else holds', async () => {
  recovered = [...recovered, record('home:/b', 'shares', 'blob-bbbbbbbb')]
  const id = listRecoveredDrafts(deps).drafts[1]!.id
  expect(await actOnRecoveredDraft(deps, { id, action: 'discard' })).toEqual({ ok: true })
  expect(recovered.map((d) => d.text)).toEqual(['first line\nmore', 'shares'])
  expect(deps.deleteBlobs).toHaveBeenCalledWith([])
  const first = listRecoveredDrafts(deps).drafts[0]!.id
  await actOnRecoveredDraft(deps, { id: first, action: 'discard' })
  expect(deps.deleteBlobs).toHaveBeenLastCalledWith(['blob-aaaaaaaa'])
})

it('an unknown id changes nothing', async () => {
  expect(await actOnRecoveredDraft(deps, { id: 'nope', action: 'discard' })).toMatchObject({
    ok: false,
  })
  expect(recovered).toHaveLength(2)
})

it('a replayed re-key does not add the same draft twice', () => {
  expect(mergeRecovered(recovered, recovered)).toEqual(recovered)
})
