import { afterEach, expect, it, vi } from 'vitest'
import { fixtureAdapter, ready } from './__fixtures__/composition-smoke'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

/** A ready pool with one lane open in this window, as a phone holds it before it backgrounds. */
async function openLane() {
  // The fake Host's private-key signing uses the RNG; the adapter gets its own port.
  vi.stubGlobal('crypto', { getRandomValues: crypto.getRandomValues.bind(crypto) })
  const fixture = await fixtureAdapter()
  const { adapter, hostId } = fixture
  await adapter.refresh()
  await ready(adapter)
  const created = await adapter.api.invoke('hosts:createLane', hostId, {
    repositoryId: '0123456789abcdef',
    name: 'Kept lane',
  })
  const before = (await adapter.api.invoke('hosts:snapshot'))[hostId]!
  return { ...fixture, sessionId: created.sessionId, laneId: created.laneId!, before }
}

const view = async (fixture: Awaited<ReturnType<typeof openLane>>) =>
  (await fixture.adapter.api.invoke('hosts:snapshot'))[fixture.hostId]

it('keeps the last-known Host and lanes, reconnecting, when the pool suspends', async () => {
  const fixture = await openLane()
  try {
    fixture.adapter.hosts.suspend()
    const kept = await view(fixture)
    expect(kept).toMatchObject({
      state: 'reconnecting',
      connectionToken: fixture.before.connectionToken,
    })
    expect(kept?.lanes.map((lane) => lane.laneId)).toEqual([fixture.laneId])
    // Every socket closed: nothing is sent until a fresh directory read admits the Host again.
    expect(fixture.adapter.hosts.connection(fixture.hostId)).toBeUndefined()
    expect(fixture.adapter.hosts.directoryReady()).toBe(false)
  } finally {
    fixture.adapter.dispose()
    fixture.host.stop()
  }
})

it('shows the last-known lanes until the new connection is ready, then the new one', async () => {
  const fixture = await openLane()
  try {
    fixture.adapter.hosts.suspend()
    let release = () => {}
    fixture.dials.hold = new Promise<void>((resolve) => (release = resolve))
    const dials = fixture.dials.count
    await fixture.adapter.refresh()
    await vi.waitFor(() => expect(fixture.dials.count).toBe(dials + 1))
    // The new connection has not answered: the lane list is not replaced by an empty one.
    const waiting = await view(fixture)
    expect(waiting?.state).toBe('reconnecting')
    expect(waiting?.lanes.map((lane) => lane.laneId)).toEqual([fixture.laneId])
    release()
    await ready(fixture.adapter)
    const live = await view(fixture)
    expect(live?.lanes.map((lane) => lane.laneId)).toEqual([fixture.laneId])
    expect(live?.connectionToken).not.toBe(fixture.before.connectionToken)
  } finally {
    fixture.adapter.dispose()
    fixture.host.stop()
  }
})

it('keeps an open lane across the suspension: it re-attaches and takes a prompt', async () => {
  const fixture = await openLane()
  try {
    const pushes: unknown[] = []
    const off = fixture.adapter.api.onSessionPush(fixture.sessionId, (push) => pushes.push(push))
    fixture.adapter.hosts.suspend()
    await fixture.adapter.refresh()
    await ready(fixture.adapter)
    // The lane re-reads on the new connection, as after any reconnect.
    await vi.waitFor(() => expect(pushes).toContainEqual({ kind: 'resync' }))
    const answer = await fixture.adapter.api.piCommand(fixture.sessionId, {
      type: 'prompt',
      message: 'Again',
    })
    expect(answer).toMatchObject({ success: true })
    off()
  } finally {
    fixture.adapter.dispose()
    fixture.host.stop()
  }
})

it('marks no suspended Host down from the directory it read before sleeping', async () => {
  const fixture = await openLane()
  try {
    fixture.adapter.hosts.suspend()
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 10 * 60_000 })
    fixture.adapter.hosts.reconcile()
    expect((await view(fixture))?.state).toBe('reconnecting')
  } finally {
    fixture.adapter.dispose()
    fixture.host.stop()
  }
})

it('still forgets every Host when the pool clears for another owner', async () => {
  const fixture = await openLane()
  try {
    fixture.adapter.hosts.suspend()
    fixture.adapter.hosts.clear()
    expect(await fixture.adapter.api.invoke('hosts:snapshot')).toEqual({})
  } finally {
    fixture.adapter.dispose()
    fixture.host.stop()
  }
})
