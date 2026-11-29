import { expect, it } from 'vitest'
import { createLaneProjection } from '@phosphor/host-client/projection'
import { transcript } from './transcript'

it('projects partial text by content index then replaces it with the authoritative message exactly once', () => {
  const p = createLaneProjection({
    now: () => 1,
    overflow: () => {
      throw new Error('Unexpected overflow')
    },
  })
  p.settle([{ role: 'user', content: 'ask' }], null)
  const delta = (i: number, text: string) =>
    p.apply({
      kind: 'event',
      event: {
        type: 'message_update',
        assistantMessageEvent: { type: 'text_delta', contentIndex: i, delta: text },
      },
    })
  delta(1, 'world')
  delta(0, 'he')
  delta(0, 'llo')
  expect(transcript(p.view())).toEqual([
    { id: 'm0', role: 'user', text: 'ask', streaming: false },
    { id: 'm1', role: 'assistant', text: 'hello\nworld', streaming: true },
  ])
  p.apply({
    kind: 'event',
    event: {
      type: 'message_end',
      message: { role: 'assistant', content: [{ type: 'text', text: 'Hello world!' }] },
    },
  })
  expect(transcript(p.view()).map(({ text, streaming }) => [text, streaming])).toEqual([
    ['ask', false],
    ['Hello world!', false],
  ])
})
