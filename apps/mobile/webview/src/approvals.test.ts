// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { createNativeEnd } from './__fixtures__/native'
import { createRealmStub } from './stub'
import { connectRealmWire } from './wire'

const HOST = 'host-1'
const remote = { kind: 'remote', hostId: HOST } as const

function setup() {
  const native = createNativeEnd()
  const stub = createRealmStub(connectRealmWire(native.relay, 'doc'), {
    back: () => true,
    authorityChanged: () => {},
    platform: 'darwin',
  })
  native.ready()
  /** Answer the latest review with `outcome`. */
  const review = (outcome: string) =>
    native.send({
      type: 'result',
      replyTo: native.of('approval.review').at(-1)!.seq,
      status: 'ok',
      value: outcome,
    })
  return { native, api: stub.api, review }
}

/** Open a lane so the stub knows which lane a handle names. */
async function openLane(
  native: ReturnType<typeof setup>['native'],
  api: ReturnType<typeof setup>['api'],
) {
  const opening = api.invoke('hosts:openLane', HOST, 'lane-1')
  native.send({
    type: 'result',
    replyTo: native.of('invoke').at(-1)!.seq,
    status: 'ok',
    value: { sessionId: 'handle-1', workspacePath: '/w', target: remote, laneId: 'lane-1' },
  })
  await opening
}

describe('realm approval interception', () => {
  it('a machine confirm asks native review by reference, never as an invoke', async () => {
    const { native, api, review } = setup()
    const run = api.invoke('ops:run', remote, { op: 'confirm.approve', args: { confirmId: 'c1' } })
    expect(native.of('invoke')).toEqual([])
    expect(native.of('approval.review')).toMatchObject([{ ref: { hostId: HOST, confirmId: 'c1' } }])
    review('approved')
    await expect(run).resolves.toEqual({
      status: 'ok',
      text: 'Approved on this phone.',
      applies: 'now',
    })
  })

  it.each([
    ['denied', 'confirm-denied', 'Denied on this phone.'],
    ['expired', 'confirm-expired', 'This request expired.'],
    ['changed', 'confirm-mismatch', 'This request changed. Review it again.'],
    ['cancelled', 'forbidden', 'Not answered on this phone.'],
    ['busy', 'busy', 'Another approval is open.'],
    ['unavailable', 'unavailable', "Approvals aren't available on this phone right now."],
    ['anything else', 'unavailable', "Approvals aren't available on this phone right now."],
  ])('a machine confirm answered %s is denied as %s', async (outcome, code, text) => {
    const { api, review } = setup()
    const run = api.invoke('ops:run', remote, { op: 'confirm.deny', args: { confirmId: 'c1' } })
    review(outcome)
    await expect(run).resolves.toEqual({ status: 'denied', code, text })
  })

  it("a dialog's confirming reply asks review for its lane; approved or denied resolves", async () => {
    const { native, api, review } = setup()
    await openLane(native, api)
    const invokes = native.of('invoke').length
    for (const [confirmed, outcome] of [
      [true, 'approved'],
      [false, 'denied'],
    ] as const) {
      const answer = api.invoke('pi:extensionUiResponse', 'handle-1', {
        type: 'extension_ui_response',
        id: 'd1',
        confirmed,
      })
      expect(native.of('approval.review').at(-1)!.ref).toEqual({
        hostId: HOST,
        laneId: 'lane-1',
        dialogId: 'd1',
      })
      review(outcome)
      await expect(answer).resolves.toBeUndefined()
    }
    expect(native.of('invoke')).toHaveLength(invokes)
  })

  it('a dialog review that did not decide rejects with its reason', async () => {
    const { native, api, review } = setup()
    await openLane(native, api)
    const confirm = { type: 'extension_ui_response', id: 'd1', confirmed: true } as const
    const expired = api.invoke('pi:extensionUiResponse', 'handle-1', confirm)
    review('expired')
    await expect(expired).rejects.toThrow('This request expired.')
    const cancelled = api.invoke('pi:extensionUiResponse', 'handle-1', confirm)
    review('cancelled')
    await expect(cancelled).rejects.toThrow('Not answered on this phone.')
  })

  it('a confirming reply on a handle this page never opened is refused locally', async () => {
    const { native, api } = setup()
    const answer = api.invoke('pi:extensionUiResponse', 'stranger', {
      type: 'extension_ui_response',
      id: 'd1',
      confirmed: true,
    })
    await expect(answer).rejects.toThrow('Not answered on this phone.')
    expect(native.received.filter((m) => m.type !== 'ready')).toEqual([])
  })

  it('other ops, cancels and value replies stay ordinary invokes', () => {
    const { native, api } = setup()
    void api.invoke('ops:run', remote, { op: 'confirm.info', args: { confirmId: 'c1' } })
    void api.invoke('pi:extensionUiResponse', 'handle-1', {
      type: 'extension_ui_response',
      id: 'd1',
      cancelled: true,
    })
    void api.invoke('pi:extensionUiResponse', 'handle-1', {
      type: 'extension_ui_response',
      id: 'd2',
      value: 'yes',
    })
    expect(native.of('approval.review')).toEqual([])
    expect(native.of('invoke').map((m) => m.channel)).toEqual([
      'ops:run',
      'pi:extensionUiResponse',
      'pi:extensionUiResponse',
    ])
  })
})
