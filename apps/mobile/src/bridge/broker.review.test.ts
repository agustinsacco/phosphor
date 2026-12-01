import { afterEach, describe, expect, it, vi } from 'vitest'
import { brokerWorld, deferred, readyHost, signedIn, tick, fakeRealm } from './__fixtures__/broker'
import type { BrokerDeps } from './broker'

const cleanups: (() => void)[] = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup()
})

function withPorts(overrides: Partial<BrokerDeps>) {
  const world = brokerWorld()
  const broker = world.broker(overrides)
  const realm = fakeRealm()
  const disconnect = broker.connect(realm.endpoint)
  cleanups.push(world.t.host.stop, () => broker.dispose(), disconnect)
  return { world, broker, realm, disconnect }
}
function reviewing() {
  const review = deferred<string>()
  const approvals = {
    ...brokerWorld().deps.approvals,
    review: vi.fn(() => review.promise),
    cancelAll: vi.fn(),
  }
  return { review, approvals, ...withPorts({ approvals }) }
}
const ref = (hostId: string) => ({ hostId, confirmId: 'c1' })
const resultsFor = (realm: ReturnType<typeof fakeRealm>, seq: number) =>
  realm.history.filter((m) => m.type === 'result' && m.replyTo === seq)

describe('approval reviews and device effects share the request lifetime', () => {
  it('background cancels an open review at once and answers it cancelled', async () => {
    const { world, realm, approvals, review } = reviewing()
    await signedIn(world, realm)
    realm.post({ type: 'approval.review', ref: ref(world.t.machine.id) })
    const seq = realm.seq()
    await vi.waitFor(() => expect(approvals.review).toHaveBeenCalledTimes(1))
    world.setActive(false)
    expect(approvals.cancelAll).toHaveBeenCalled()
    expect(await realm.result(seq, 500)).toMatchObject({ status: 'ok', value: 'cancelled' })
    review.resolve('approved')
    await tick()
    expect(resultsFor(realm, seq)).toHaveLength(1)
  })

  it('replacing the realm endpoint cancels the open review', async () => {
    const { world, broker, realm, approvals } = reviewing()
    await signedIn(world, realm)
    realm.post({ type: 'approval.review', ref: ref(world.t.machine.id) })
    await vi.waitFor(() => expect(approvals.review).toHaveBeenCalledTimes(1))
    approvals.cancelAll.mockClear()
    cleanups.push(broker.connect(fakeRealm().endpoint))
    expect(approvals.cancelAll).toHaveBeenCalled()
  })

  it('disconnecting the realm endpoint cancels the open review', async () => {
    const { world, realm, approvals, disconnect } = reviewing()
    await signedIn(world, realm)
    realm.post({ type: 'approval.review', ref: ref(world.t.machine.id) })
    await vi.waitFor(() => expect(approvals.review).toHaveBeenCalledTimes(1))
    approvals.cancelAll.mockClear()
    disconnect()
    expect(approvals.cancelAll).toHaveBeenCalled()
  })

  it('a dialog the reviewer reopens reaches the current document as its lane event', async () => {
    const { world, broker, realm } = withPorts({})
    await signedIn(world, realm)
    const request = { type: 'extension_ui_request', id: 'd1', method: 'confirm', title: 'Run?' }
    broker.reopenDialog('lane-handle', request)
    await vi.waitFor(() =>
      expect(realm.events('pi:event:lane-handle')).toEqual([
        { topic: 'pi:event:lane-handle', args: [{ kind: 'extension-ui', request }] },
      ]),
    )
  })

  it('no review opens before the broker is ready', async () => {
    const { realm, approvals } = reviewing()
    await realm.ready()
    await tick(50)
    realm.post({ type: 'approval.review', ref: ref('h') })
    expect(await realm.result(realm.seq())).toMatchObject({ status: 'ok', value: 'unavailable' })
    expect(approvals.review).not.toHaveBeenCalled()
  })

  it('a review that settles after its document was replaced never answers the new one', async () => {
    const { world, realm, review } = reviewing()
    await signedIn(world, realm)
    realm.post({ type: 'approval.review', ref: ref(world.t.machine.id) })
    const seq = realm.seq()
    await tick()
    await realm.ready()
    const replacement = realm.document
    review.resolve('approved')
    await tick()
    expect(
      realm.history.some(
        (m) => m.document === replacement && m.type === 'result' && m.replyTo === seq,
      ),
    ).toBe(false)
  })

  it('the trusted reviewer reads the broker authority: owner, client, document and epoch', async () => {
    const { world, broker, realm } = reviewing()
    await signedIn(world, realm)
    expect(broker.authority()).toEqual({
      owner: world.owner.ownerId,
      client: world.clientId,
      document: realm.document,
      epoch: expect.any(Number),
    })
    world.setActive(false)
    expect(broker.authority()).toBeNull()
  })

  it('reviews count against the 16-call window', async () => {
    const { world, realm } = reviewing()
    await signedIn(world, realm)
    for (let i = 0; i < 16; i++)
      realm.post({ type: 'approval.review', ref: ref(world.t.machine.id) })
    expect(await realm.invoke('account:get')).toMatchObject({ status: 'not-sent' })
  })

  it('an external link confirmed after a fence is not opened', async () => {
    const confirm = deferred<boolean>()
    const device = { confirmOpen: vi.fn(() => confirm.promise), openUrl: vi.fn(async () => {}) }
    const { world, realm } = withPorts({ device })
    await signedIn(world, realm)
    realm.post({ type: 'device.effect', effect: { kind: 'openExternal', url: 'https://x.test/' } })
    await vi.waitFor(() => expect(device.confirmOpen).toHaveBeenCalled())
    world.setActive(false)
    confirm.resolve(true)
    await tick()
    expect(device.openUrl).not.toHaveBeenCalled()
  })

  it.each(['disconnect', 'new document', 'dispose'] as const)(
    'an external link confirmed after %s, with no replacement document, is not opened',
    async (loss) => {
      const confirm = deferred<boolean>()
      const device = { confirmOpen: vi.fn(() => confirm.promise), openUrl: vi.fn(async () => {}) }
      const { world, broker, realm, disconnect } = withPorts({ device })
      await signedIn(world, realm)
      realm.post({
        type: 'device.effect',
        effect: { kind: 'openExternal', url: 'https://x.test/' },
      })
      await vi.waitFor(() => expect(device.confirmOpen).toHaveBeenCalled())
      if (loss === 'disconnect') disconnect()
      else if (loss === 'new document') realm.start()
      else broker.dispose()
      confirm.resolve(true)
      await tick()
      expect(device.openUrl).not.toHaveBeenCalled()
    },
  )

  it('a saved file is shared with the MIME the realm validated', async () => {
    const share = vi.fn(async () => {})
    const device = { confirmOpen: async () => false, openUrl: async () => {}, share }
    const { world, realm } = withPorts({ device })
    await signedIn(world, realm)
    realm.post({
      type: 'device.effect',
      effect: { kind: 'save', name: 'a.txt', mime: 'text/plain', bytes: 'aGk=' },
    })
    await vi.waitFor(() =>
      expect(share).toHaveBeenCalledWith(
        expect.objectContaining({ mime: 'text/plain' }),
        expect.any(Function),
      ),
    )
  })
})

async function sharing() {
  const chooser = deferred<void>()
  const share = vi.fn(() => chooser.promise)
  const { world, realm } = withPorts({
    device: { confirmOpen: async () => false, openUrl: async () => {}, share },
  })
  await signedIn(world, realm)
  realm.post({
    type: 'device.effect',
    effect: { kind: 'save', name: 'a.txt', mime: 'text/plain', bytes: 'aGk=' },
  })
  const seq = realm.seq()
  await vi.waitFor(() => expect(share).toHaveBeenCalledOnce())
  return { chooser, world, realm, seq }
}

describe('local share-sheet completion', () => {
  it.each([true, false])(
    'answers success after the chooser backgrounds the phone (foreground first: %s)',
    async (foregroundFirst) => {
      const { chooser, world, realm, seq } = await sharing()
      world.setActive(false)
      if (foregroundFirst) world.setActive(true)
      chooser.resolve()
      expect(await realm.result(seq)).toMatchObject({ status: 'ok', value: null })
      expect(resultsFor(realm, seq)).toHaveLength(1)
    },
  )

  it.each(['sign-out', 'document replacement'] as const)(
    'drops the share-sheet result on %s',
    async (loss) => {
      const { chooser, world, realm, seq } = await sharing()
      world.setActive(false)
      if (loss === 'sign-out') await world.runtime.account.signOut()
      else await realm.ready()
      chooser.resolve()
      await tick()
      expect(resultsFor(realm, seq)).toEqual([])
    },
  )
})

describe('push and link taps', () => {
  it('a tap between a document start and its ready is delivered once it is ready', async () => {
    const { world, broker, realm } = withPorts({})
    await signedIn(world, realm)
    await readyHost(world, realm)
    realm.start()
    const tap = { hostId: world.t.machine.id, laneId: 'l1' }
    expect(broker.openLink(tap, world.owner.ownerId)).toBe(true)
    realm.announce()
    await vi.waitFor(() =>
      expect(realm.events('openLane')).toEqual([{ topic: 'openLane', args: [tap] }]),
    )
  })

  it('a queued tap is dropped when the owner signs out', async () => {
    const { world, broker, realm } = withPorts({})
    await signedIn(world, realm)
    await readyHost(world, realm)
    realm.start()
    expect(broker.openLink({ hostId: world.t.machine.id, laneId: 'l1' }, world.owner.ownerId)).toBe(
      true,
    )
    await world.runtime.account.signOut()
    await realm.result(1)
    await tick(50)
    expect(
      realm.history.some(
        (m) => m.type === 'events' && m.events.some((e) => e.topic === 'openLane'),
      ),
    ).toBe(false)
  })
})
