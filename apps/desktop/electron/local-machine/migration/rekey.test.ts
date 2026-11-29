import { expect, it } from 'vitest'
import { remoteLaneResourceKey } from '@shared/remote-host'
import { MACHINE_ID, planFacts, session } from './__fixtures__/plan-facts'
import { buildPlan } from './plan'
import { draftsAccounted, rekeyDevice } from './rekey'

const plan = buildPlan(planFacts())
const HOME = `home:host:${MACHINE_ID}/machine`
const record = (key: string, updatedAt: number, extra = {}) => ({
  key,
  text: key,
  attachments: [{ kind: 'image', name: 'a.png', size: 1, blobId: `blob-${updatedAt}-aaaa` }],
  workspacePath: '/old',
  updatedAt,
  ...extra,
})

it('keeps every unmapped draft: the newest home draft fills This Mac’s home, the rest are recovered', () => {
  const lane = session(1).path
  const saved = {
    drafts: {
      'home:/a': record('home:/a', 1),
      'home:/b': record('home:/b', 5),
      'session:/gone.jsonl': record('session:/gone.jsonl', 3),
      [`session:${lane}`]: record(`session:${lane}`, 2),
    },
  }
  const result = rekeyDevice(saved, plan, MACHINE_ID)
  const laneKey = remoteLaneResourceKey(MACHINE_ID, plan.laneIds[lane]!)
  expect(Object.keys(result.fields.drafts).sort()).toEqual([HOME, laneKey].sort())
  expect(result.fields.drafts[HOME]).toMatchObject({
    key: HOME,
    text: 'home:/b',
    attachments: saved.drafts['home:/b'].attachments,
  })
  expect((result.fields.drafts[HOME] as { workspacePath?: string }).workspacePath).toBeUndefined()
  expect(result.fields.recoveredDrafts).toEqual([
    saved.drafts['session:/gone.jsonl'],
    saved.drafts['home:/a'],
  ])
  expect(draftsAccounted(saved, result)).toBe(true)
})

it('a placement that loses a draft is caught before the commit', () => {
  const saved = { drafts: { 'home:/a': record('home:/a', 1), 'home:/b': record('home:/b', 2) } }
  const result = rekeyDevice(saved, plan, MACHINE_ID)
  const lost = { ...result, fields: { ...result.fields, recoveredDrafts: [] } }
  expect(draftsAccounted(saved, lost)).toBe(false)
})
