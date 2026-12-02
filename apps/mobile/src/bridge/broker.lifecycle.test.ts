import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  brokerWorld,
  deferred,
  readyHost,
  signedIn,
  startBroker,
  tick,
} from './__fixtures__/broker'
import { SUSPEND_GRACE_MS } from './broker'

const cleanups: (() => void)[] = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup()
})
const started = (world = brokerWorld()) => startBroker(cleanups, world)

async function connected() {
  const run = started()
  await signedIn(run.world, run.realm)
  await readyHost(run.world, run.realm)
  return run
}
const hostTraffic = (requests: string[]) =>
  requests.filter((r) => r.endsWith('/api/v1/machines') || r.endsWith('/api/v1/grants'))

describe('broker lifecycle: fences and background suspension', () => {
  it('a call in flight at background is answered unknown at the epoch the realm holds', async () => {
    const { world, realm } = await connected()
    const gate = deferred<void>()
    world.control.gate = gate.promise
    const seq = realm.send('control:machines')
    await tick()
    world.setActive(false)
    expect(await realm.result(seq, 500)).toMatchObject({ status: 'unknown' })
    gate.resolve()
    await tick(50)
    expect(realm.received.filter((m) => m.type === 'result' && m.replyTo === seq)).toHaveLength(1)
    expect(realm.failures).toEqual([])
  })

  it('a foreground within the grace keeps the sockets and reads no directory or grant', async () => {
    const { world, realm } = await connected()
    const from = world.calls.length
    const closed = world.native.closed.length
    world.setActive(false)
    world.clock.now += SUSPEND_GRACE_MS / 2
    world.setActive(true)
    await tick(60)
    expect(hostTraffic(world.requests(from))).toEqual([])
    expect(world.native.closed.length).toBe(closed)
    await readyHost(world, realm)
  })

  it('a foreground after the grace suspends even if the timer never fired', async () => {
    const { world, realm } = await connected()
    const from = world.calls.length
    const closed = world.native.closed.length
    const dialed = world.sockets.length
    world.setActive(false)
    world.clock.now += SUSPEND_GRACE_MS + 1000
    world.setActive(true)
    expect(world.native.closed.length).toBeGreaterThan(closed)
    await vi.waitFor(() =>
      expect(hostTraffic(world.requests(from))).toEqual([
        'GET /api/v1/machines',
        'POST /api/v1/grants',
      ]),
    )
    await readyHost(world, realm)
    expect(world.sockets.length).toBe(dialed + 1)
  })

  it('a suspension keeps the last-known Host for the realm, reconnecting, until it is back', async () => {
    const { world, realm } = await connected()
    const gate = deferred<void>()
    world.control.gate = gate.promise
    world.setActive(false)
    world.clock.now += SUSPEND_GRACE_MS + 1000
    world.setActive(true)
    // The directory read is still on its way: the realm keeps what it showed, marked stale.
    const kept = await realm.invoke('hosts:snapshot')
    expect(kept.type === 'result' && kept.status === 'ok' && kept.value).toMatchObject({
      [world.t.machine.id]: { state: 'reconnecting' },
    })
    gate.resolve()
    await readyHost(world, realm)
  })

  it('a socket that died in the grace is not redialed in the background, then reconnects', async () => {
    const { world, realm } = await connected()
    const dialed = world.sockets.length
    world.setActive(false)
    world.native.emit('onClose', { id: world.sockets.at(-1)!, code: 1006 })
    await tick(1500)
    expect(world.sockets.length).toBe(dialed)
    world.clock.now += 3000
    world.setActive(true)
    await readyHost(world, realm)
    expect(world.sockets.length).toBe(dialed + 1)
  })
})
