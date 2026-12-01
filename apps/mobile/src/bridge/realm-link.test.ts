import { describe, expect, it, vi } from 'vitest'
import { MOBILE_BRIDGE_LIMITS, decodeNativeMessage } from '@phosphor/shared/mobile-bridge'
import { createRealmLink, type LinkCore } from './realm-link'
import { STREAM_TOO_LARGE, type RealmEndpoint } from './wire'

function link(value: unknown, fail?: Error) {
  const texts: string[] = []
  let handler: Parameters<RealmEndpoint['onMessage']>[0] = () => false
  const endpoint: RealmEndpoint = {
    send: () => {},
    post: (text) => void texts.push(text),
    onMessage: (fn) => ((handler = fn), () => {}),
    onDocumentStart: () => () => {},
  }
  const core: LinkCore = {
    epoch: () => 1,
    platform: 'linux',
    invoke: async (_c, _a, dispatched) => {
      dispatched()
      if (fail) throw fail
      return { status: 'ok', value }
    },
    subscribe: () => () => {},
    onSessionPush: () => () => {},
    review: async () => 'unavailable',
    effect: async () => {},
    adopted: () => {},
    admitting: () => true,
    opened: () => {},
  }
  createRealmLink(endpoint, core)
  handler({ v: 1, document: 'd', epoch: 0, seq: 1, type: 'ready' })
  handler({
    v: 1,
    document: 'd',
    epoch: 1,
    seq: 2,
    type: 'invoke',
    channel: 'hosts:snapshot',
    args: [],
  })
  return texts
}

describe('createRealmLink', () => {
  it('answers a result too large for one bridge stream with an error instead of dropping it', async () => {
    const texts = link('x'.repeat(MOBILE_BRIDGE_LIMITS.streamBytes + 1))
    await vi.waitFor(() => {
      const last = decodeNativeMessage(texts.at(-1)!)
      expect(last.ok && last.message).toMatchObject({
        type: 'result',
        replyTo: 2,
        status: 'error',
        message: STREAM_TOO_LARGE,
      })
    })
  })

  it.each([
    ['a too-long', 'x'.repeat(5000)],
    ['an empty', ''],
  ])('%s error message is bounded to the realm decoder’s text rule', async (_, text) => {
    const texts = link(null, new Error(text))
    await vi.waitFor(() => {
      const last = decodeNativeMessage(texts.at(-1)!)
      expect(last.ok && last.message).toMatchObject({ type: 'result', replyTo: 2, status: 'error' })
    })
  })
})
