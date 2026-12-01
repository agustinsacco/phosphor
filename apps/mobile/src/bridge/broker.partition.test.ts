import { afterEach, describe, expect, it, vi } from 'vitest'
import { createBrokerStorage } from './broker-storage'
import {
  brokerWorld,
  deferred,
  fakeOwnerMarker,
  signedIn,
  startBroker,
  tick,
} from './__fixtures__/broker'
import { REALM_NO_OWNER } from './broker'

const cleanups: (() => void)[] = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup()
})
const started = (world = brokerWorld()) => startBroker(cleanups, world)
const answeredReady = (realm: ReturnType<typeof started>['realm'], document: string) =>
  realm.history.some((m) => m.type === 'result' && m.replyTo === 1 && m.document === document)

/** Signed in with a clean install tag, so the owner's tag is committed. */
async function signedInClean() {
  const marker = fakeOwnerMarker(REALM_NO_OWNER)
  const run = started(brokerWorld({ marker }))
  await signedIn(run.world, run.realm)
  await vi.waitFor(() => expect(marker.tag).toMatch(/^[0-9a-f]{64}$/))
  return { ...run, marker, tag: marker.tag }
}

describe('page-storage partition (contract §3.5)', () => {
  it('an absent owner tag clears page storage before any document is admitted', async () => {
    const marker = fakeOwnerMarker(null)
    const { realm } = started(brokerWorld({ marker }))
    realm.navigate()
    const first = realm.document
    await vi.waitFor(() => expect(realm.endpoint.reload).toHaveBeenCalledTimes(1))
    expect(realm.endpoint.clearStorage).toHaveBeenCalledTimes(1)
    expect(answeredReady(realm, first)).toBe(false)
    expect(await realm.result(1)).toMatchObject({ status: 'ok' })
    expect(realm.document).not.toBe(first)
    expect(marker.tag).toBe(REALM_NO_OWNER)
  })

  it('a delayed clear keeps the old document out and commits the tag only after it', async () => {
    const { realm, marker, tag } = await signedInClean()
    const clear = deferred<void>()
    realm.endpoint.clearStorage.mockReturnValueOnce(clear.promise)
    realm.send('account:signOut')
    await vi.waitFor(() => expect(realm.endpoint.clearStorage).toHaveBeenCalledTimes(1))
    expect(marker.tag).toBe(tag)
    expect(realm.post({ type: 'invoke', channel: 'account:get', args: [] })).toBe(false)
    // The old page announces itself again, with no native document behind it.
    expect(realm.announce()).toBe(false)
    expect(answeredReady(realm, realm.document)).toBe(false)
    expect(realm.endpoint.reload).not.toHaveBeenCalled()
    clear.resolve()
    await vi.waitFor(() => expect(realm.endpoint.reload).toHaveBeenCalledTimes(1))
    expect(marker.tag).toBe(REALM_NO_OWNER)
    expect(await realm.result(1)).toMatchObject({ status: 'ok' })
  })

  it('a rejected clear keeps admission closed: no reload, no new tag, no document', async () => {
    const { realm, marker, tag } = await signedInClean()
    realm.endpoint.clearStorage.mockRejectedValueOnce(new Error('WebView storage unavailable'))
    realm.send('account:signOut')
    await vi.waitFor(() => expect(realm.endpoint.clearStorage).toHaveBeenCalledTimes(1))
    await tick()
    expect(realm.endpoint.reload).not.toHaveBeenCalled()
    expect(marker.tag).toBe(tag)
    realm.navigate()
    await tick(60)
    expect(answeredReady(realm, realm.document)).toBe(false)
  })

  it('one ready per native document: a page cannot re-announce itself into admission', async () => {
    const { world, realm } = started()
    await signedIn(world, realm)
    expect(realm.announce()).toBe(false)
    await tick()
    expect(answeredReady(realm, realm.document)).toBe(false)
    expect(realm.navigate()).toBe(true)
    expect(await realm.result(1)).toMatchObject({ status: 'ok' })
  })
})

const replied = (realm: ReturnType<typeof started>['realm'], seq: number) =>
  realm.received.some((m) => m.type === 'result' && m.replyTo === seq)

/**
 * Signed out and admitted, then the realm signs in; once the owner exists the realm asks for
 * its account, whose answer is the owner's data. Returns that call's seq.
 */
async function signInFrom(run: ReturnType<typeof started>) {
  await run.realm.ready()
  await vi.waitFor(() => expect(run.world.runtime.account.state().status).toBe('signed-out'))
  run.realm.send('account:signIn')
  await vi.waitFor(() => expect(run.world.runtime.account.session()?.clientId).toBeTruthy())
  return run.realm.send('account:get')
}

/** Broker storage over a file whose writes never land: the process dies before they do. */
const unlandedStorage = (text: string) =>
  createBrokerStorage({ exists: true, textSync: () => text, write: () => new Promise(() => {}) })

describe('owner marker (contract §3.5): its own durable write admits', () => {
  it('a rejected marker write after the clear keeps admission closed: no reload, no document', async () => {
    const marker = fakeOwnerMarker(null)
    marker.reject = true
    const { realm } = started(brokerWorld({ marker }))
    realm.navigate()
    await vi.waitFor(() => expect(realm.endpoint.clearStorage).toHaveBeenCalledTimes(1))
    await tick()
    expect(marker.writes).toEqual([REALM_NO_OWNER])
    expect(realm.endpoint.reload).not.toHaveBeenCalled()
    expect(answeredReady(realm, realm.document)).toBe(false)
  })

  it("a first owner's answers wait for the marker write and cross once it lands", async () => {
    const marker = fakeOwnerMarker(REALM_NO_OWNER)
    const write = deferred<void>()
    marker.gate = write.promise
    const run = started(brokerWorld({ marker }))
    const seq = await signInFrom(run)
    await vi.waitFor(() => expect(marker.writes).toHaveLength(1))
    await tick(60)
    expect(replied(run.realm, seq)).toBe(false)
    write.resolve()
    // Held messages cross in order: the fence's epoch, then the answer to the stale call.
    await run.realm.result(seq)
    expect(await run.realm.invoke('account:get')).toMatchObject({
      status: 'ok',
      value: { account: { status: 'signed-in' } },
    })
    expect(marker.tag).toMatch(/^[0-9a-f]{64}$/)
    expect(run.realm.endpoint.reload).not.toHaveBeenCalled()
    expect(run.realm.failures).toEqual([])
  })

  it("a rejected first-owner marker write closes the document before the owner's data crosses", async () => {
    const marker = fakeOwnerMarker(REALM_NO_OWNER)
    const run = started(brokerWorld({ marker }))
    marker.reject = true
    const seq = await signInFrom(run)
    await vi.waitFor(() => expect(marker.writes).toHaveLength(1))
    await tick(60)
    expect(replied(run.realm, seq)).toBe(false)
    expect(run.realm.post({ type: 'invoke', channel: 'account:get', args: [] })).toBe(false)
    expect(marker.tag).toBe(REALM_NO_OWNER)
  })

  it('a restart after the marker never landed: the next owner finds no page-storage canary', async () => {
    const page = new Map<string, string>()
    const disk = JSON.stringify({ 'phosphor.mobile.realm-owner.v1': REALM_NO_OWNER })
    const marker = fakeOwnerMarker(REALM_NO_OWNER)
    marker.gate = new Promise(() => {})
    const first = started(brokerWorld({ marker, prefs: unlandedStorage(disk) }))
    first.realm.endpoint.clearStorage.mockImplementation(async () => page.clear())
    const seq = await signInFrom(first)
    await tick(60)
    // The page keeps whatever its owner's answers carried.
    if (replied(first.realm, seq)) page.set('canary', first.world.owner.ownerId)
    first.broker.dispose()

    marker.gate = null
    const second = started(brokerWorld({ marker, prefs: unlandedStorage(disk) }))
    second.realm.endpoint.clearStorage.mockImplementation(async () => page.clear())
    await signedIn(second.world, second.realm)
    expect(page.has('canary')).toBe(false)
    await vi.waitFor(() => expect(marker.tag).toMatch(/^[0-9a-f]{64}$/))
  })
})
