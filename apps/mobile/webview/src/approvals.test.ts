// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { createNativeEnd } from './__fixtures__/native'
import { createRealmStub } from './stub'
import { connectRealmWire } from './wire'

const HOST = 'host-1'
const remote = { kind: 'remote', hostId: HOST } as const
const NOT_CONFIRMED = 'Not confirmed. Check the request before retrying.'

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
type Setup = ReturnType<typeof setup>

/** Open a lane so the stub knows which lane a handle names. */
async function openLane({ native, api }: Setup) {
  const opening = api.invoke('hosts:openLane', HOST, 'lane-1')
  native.send({
    type: 'result',
    replyTo: native.of('invoke').at(-1)!.seq,
    status: 'ok',
    value: { sessionId: 'handle-1', workspacePath: '/w', target: remote, laneId: 'lane-1' },
  })
  await opening
}

/** The lane's stream shows a dialog, as the broker forwards it to the page. */
function showDialog({ native }: Setup, request: Record<string, unknown>) {
  native.send({
    type: 'events',
    events: [
      {
        topic: 'pi:event:handle-1',
        args: [{ kind: 'extension-ui', request: { type: 'extension_ui_request', ...request } }],
      },
    ],
  })
}
const confirmDialog = { id: 'd1', method: 'confirm', title: 'Run it?', message: 'rm -rf build' }
const selectDialog = { id: 'd2', method: 'select', title: 'Pick', options: ['Allow', 'Deny'] }
const reply = (id: string, answer: Record<string, unknown>) =>
  ({ type: 'extension_ui_response', id, ...answer }) as never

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
    ['unknown', 'confirm-mismatch', NOT_CONFIRMED],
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

  it.each([
    ['a confirm, confirmed', confirmDialog, { confirmed: true }],
    ['a confirm, declined', confirmDialog, { confirmed: false }],
    ['a select, by value', selectDialog, { value: 'Allow' }],
  ])('every reply to %s the page saw asks review for its lane', async (_, dialog, answer) => {
    const setupResult = setup()
    const { native, api, review } = setupResult
    await openLane(setupResult)
    showDialog(setupResult, dialog)
    const invokes = native.of('invoke').length
    const answering = api.invoke('pi:extensionUiResponse', 'handle-1', reply(dialog.id, answer))
    expect(native.of('approval.review').at(-1)!.ref).toEqual({
      hostId: HOST,
      laneId: 'lane-1',
      dialogId: dialog.id,
    })
    review('approved')
    await expect(answering).resolves.toBeUndefined()
    expect(native.of('invoke')).toHaveLength(invokes)
  })

  it.each([
    ['a confirm', confirmDialog, { confirmed: true }],
    ['a select', selectDialog, { value: 'Allow' }],
  ])(
    'a page Cancel or Back on %s hides it locally: no review, nothing sent, still answerable',
    async (_, dialog, answer) => {
      const setupResult = setup()
      const { native, api, review } = setupResult
      await openLane(setupResult)
      showDialog(setupResult, dialog)
      const invokes = native.of('invoke').length
      const dismissed = api.invoke(
        'pi:extensionUiResponse',
        'handle-1',
        reply(dialog.id, { cancelled: true }),
      )
      await expect(dismissed).resolves.toBeUndefined()
      expect(native.of('approval.review')).toEqual([])
      expect(native.of('invoke')).toHaveLength(invokes)
      // The dialog stays pending on the Host; its real answer still goes to native review.
      const answering = api.invoke('pi:extensionUiResponse', 'handle-1', reply(dialog.id, answer))
      expect(native.of('approval.review')).toHaveLength(1)
      review('approved')
      await expect(answering).resolves.toBeUndefined()
      expect(native.of('invoke')).toHaveLength(invokes)
    },
  )

  it('a dialog review that did not decide rejects with its reason', async () => {
    const setupResult = setup()
    const { api, review } = setupResult
    await openLane(setupResult)
    for (const [outcome, text] of [
      ['expired', 'This request expired.'],
      ['cancelled', 'Not answered on this phone.'],
      ['unknown', NOT_CONFIRMED],
    ]) {
      showDialog(setupResult, confirmDialog)
      const answer = api.invoke(
        'pi:extensionUiResponse',
        'handle-1',
        reply('d1', { confirmed: true }),
      )
      review(outcome!)
      await expect(answer).rejects.toThrow(text)
    }
  })

  it('input and editor replies, and replies to a dialog the page never saw, stay ordinary', async () => {
    const setupResult = setup()
    const { native, api } = setupResult
    await openLane(setupResult)
    showDialog(setupResult, { id: 'd3', method: 'input', title: 'Name?' })
    const before = native.of('invoke').length
    void api.invoke('pi:extensionUiResponse', 'handle-1', reply('d3', { value: 'x' }))
    void api.invoke('pi:extensionUiResponse', 'handle-1', reply('unseen', { confirmed: true }))
    void api.invoke('pi:extensionUiResponse', 'stranger', reply('d1', { confirmed: true }))
    void api.invoke('ops:run', remote, { op: 'confirm.info', args: { confirmId: 'c1' } })
    expect(native.of('approval.review')).toEqual([])
    expect(
      native
        .of('invoke')
        .slice(before)
        .map((m) => m.channel),
    ).toEqual([
      'pi:extensionUiResponse',
      'pi:extensionUiResponse',
      'pi:extensionUiResponse',
      'ops:run',
    ])
  })
})
