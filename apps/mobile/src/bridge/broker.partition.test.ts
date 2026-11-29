import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  brokerWorld,
  deferred,
  memoryPrefs,
  signedIn,
  startBroker,
  tick,
} from './__fixtures__/broker'
import { REALM_NO_OWNER, REALM_OWNER_KEY } from './broker'

const cleanups: (() => void)[] = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup()
})
const started = (world = brokerWorld()) => startBroker(cleanups, world)
const answeredReady = (realm: ReturnType<typeof started>['realm'], document: string) =>
  realm.history.some((m) => m.type === 'result' && m.replyTo === 1 && m.document === document)

/** Signed in with a clean install tag, so the owner's tag is committed. */
async function signedInClean() {
  const prefs = memoryPrefs({ [REALM_OWNER_KEY]: REALM_NO_OWNER })
  const run = started(brokerWorld({ prefs }))
  await signedIn(run.world, run.realm)
  await vi.waitFor(() => expect(prefs.data.get(REALM_OWNER_KEY)).toMatch(/^[0-9a-f]{64}$/))
  return { ...run, prefs, tag: prefs.data.get(REALM_OWNER_KEY) }
}

describe('page-storage partition (contract §3.5)', () => {
  it('an absent owner tag clears page storage before any document is admitted', async () => {
    const prefs = memoryPrefs()
    const { realm } = started(brokerWorld({ prefs }))
    realm.navigate()
    const first = realm.document
    await vi.waitFor(() => expect(realm.endpoint.reload).toHaveBeenCalledTimes(1))
    expect(realm.endpoint.clearStorage).toHaveBeenCalledTimes(1)
    expect(answeredReady(realm, first)).toBe(false)
    expect(await realm.result(1)).toMatchObject({ status: 'ok' })
    expect(realm.document).not.toBe(first)
    expect(prefs.data.get(REALM_OWNER_KEY)).toBe(REALM_NO_OWNER)
  })

  it('a delayed clear keeps the old document out and commits the tag only after it', async () => {
    const { realm, prefs, tag } = await signedInClean()
    const clear = deferred<void>()
    realm.endpoint.clearStorage.mockReturnValueOnce(clear.promise)
    realm.send('account:signOut')
    await vi.waitFor(() => expect(realm.endpoint.clearStorage).toHaveBeenCalledTimes(1))
    expect(prefs.data.get(REALM_OWNER_KEY)).toBe(tag)
    // The old page announces itself again, with no native document behind it.
    expect(realm.announce()).toBe(false)
    expect(realm.post({ type: 'invoke', channel: 'account:get', args: [] })).toBe(false)
    expect(answeredReady(realm, realm.document)).toBe(false)
    expect(realm.endpoint.reload).not.toHaveBeenCalled()
    clear.resolve()
    await vi.waitFor(() => expect(realm.endpoint.reload).toHaveBeenCalledTimes(1))
    expect(prefs.data.get(REALM_OWNER_KEY)).toBe(REALM_NO_OWNER)
    expect(await realm.result(1)).toMatchObject({ status: 'ok' })
  })

  it('a rejected clear keeps admission closed: no reload, no new tag, no document', async () => {
    const { realm, prefs, tag } = await signedInClean()
    realm.endpoint.clearStorage.mockRejectedValueOnce(new Error('WebView storage unavailable'))
    realm.send('account:signOut')
    await vi.waitFor(() => expect(realm.endpoint.clearStorage).toHaveBeenCalledTimes(1))
    await tick()
    expect(realm.endpoint.reload).not.toHaveBeenCalled()
    expect(prefs.data.get(REALM_OWNER_KEY)).toBe(tag)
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
