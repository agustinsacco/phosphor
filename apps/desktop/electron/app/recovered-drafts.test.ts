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

it('restore hands back a copy for This Mac’s home and changes nothing; the record stays', async () => {
  const setDraft = vi.spyOn(deps, 'setDraft')
  const id = listRecoveredDrafts(deps).drafts[0]!.id
  const result = await actOnRecoveredDraft(deps, { id, action: 'restore' })
  expect(result).toMatchObject({
    ok: true,
    key: HOME,
    draft: { key: HOME, text: 'first line\nmore' },
  })
  expect(result.draft!.attachments[0]!.blobId).toBe('blob-aaaaaaaa')
  expect(result.draft!.workspacePath).toBeUndefined()
  expect(setDraft).not.toHaveBeenCalled()
  expect(drafts).toEqual({})
  expect(recovered).toHaveLength(2)
})

it('discard only removes the record; the orphan sweep owns the images', async () => {
  const id = listRecoveredDrafts(deps).drafts[0]!.id
  expect(await actOnRecoveredDraft(deps, { id, action: 'discard' })).toEqual({ ok: true })
  expect(recovered.map((d) => d.text)).toEqual(['other'])
  expect(deps.deleteBlobs).not.toHaveBeenCalled()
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
