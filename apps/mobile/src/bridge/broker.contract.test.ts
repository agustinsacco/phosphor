import { afterEach, describe, expect, it, vi } from 'vitest'
import { brokerWorld, fakeRealm, memoryPrefs, type FakeRealm } from './__fixtures__/broker'
import { REALM_OWNER_KEY, type Broker } from './broker'
import { NO_TERMINAL, NO_CONFIGURE, SIGN_IN_FIRST, UNKNOWN_CHANNEL } from './channels'
import { BASH_REFUSED } from './decoders'
import { NOT_SENT } from './realm-link'

const cleanups: (() => void)[] = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup()
})

function started(world = brokerWorld()) {
  const broker = world.broker()
  const realm = fakeRealm()
  const disconnect = broker.connect(realm.endpoint)
  cleanups.push(world.t.host.stop, () => broker.dispose(), disconnect)
  return { world, broker, realm }
}

async function signedIn(world: ReturnType<typeof brokerWorld>, broker: Broker, realm: FakeRealm) {
  await realm.ready()
  await vi.waitFor(() => expect(world.runtime.account.state().status).toBe('signed-out'))
  expect(await realm.invoke('account:signIn')).toMatchObject({ status: 'ok' })
  await vi.waitFor(() => expect(world.runtime.account.session()?.clientId).toBe(world.clientId))
  return broker
}

async function readyHost(world: ReturnType<typeof brokerWorld>, realm: FakeRealm) {
  await vi.waitFor(
    async () => {
      const result = await realm.invoke('hosts:snapshot')
      expect(result.type === 'result' && result.status === 'ok' && result.value).toMatchObject({
        [world.t.machine.id]: { state: 'ready' },
      })
    },
    { timeout: 4000, interval: 25 },
  )
}

describe('createBroker over a fake Control and fake Host', () => {
  it('sign-in -> machines -> open lane -> prompt executes exactly once', async () => {
    const { world, broker, realm } = started()
    await signedIn(world, broker, realm)
    const machines = await realm.invoke('control:machines')
    expect(machines).toMatchObject({ status: 'ok', value: { ok: true } })
    await readyHost(world, realm)
    const opened = await realm.invoke('hosts:createLane', world.t.machine.id, {
      repositoryId: '0123456789abcdef',
    })
    expect(opened).toMatchObject({ status: 'ok', value: { target: { kind: 'remote' } } })
    const handle = opened.type === 'result' && opened.status === 'ok' && opened.value
    const id = (handle as { sessionId: string }).sessionId
    // The chat store hydrates first; the lane stream holds pushes until it does.
    await realm.invoke('pi:command', id, { type: 'get_messages', id: 'm1' })
    const before = world.t.host.executions()
    const prompt = await realm.invoke('pi:command', id, { type: 'prompt', message: 'hi', id: 'p1' })
    expect(prompt).toMatchObject({ status: 'ok', value: { success: true } })
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(world.t.host.executions() - before).toBe(1)
    await vi.waitFor(() => expect(realm.events(`pi:event:${id}`).length).toBeGreaterThan(0))
    expect(realm.events('account').length).toBeGreaterThan(0)
  })

  it('a token or grant canary never appears in any message to the realm', async () => {
    const { world, broker, realm } = started()
    await signedIn(world, broker, realm)
    await realm.invoke('control:machines')
    await readyHost(world, realm)
    await realm.invoke('account:get')
    expect(world.secrets.length).toBeGreaterThanOrEqual(3)
    const all = realm.wire.join('\n')
    for (const secret of [...world.secrets, 'Bearer ', world.owner.sessionId])
      expect(all).not.toContain(secret)
  })

  it('refuses unadmitted channels with typed text, before the adapter', async () => {
    const { world, broker, realm } = started()
    expect(await realm.ready()).toMatchObject({ status: 'ok', value: { platform: 'linux' } })
    await vi.waitFor(() => expect(world.runtime.account.state().status).toBe('signed-out'))
    expect(await realm.invoke('hosts:snapshot')).toMatchObject({ message: SIGN_IN_FIRST })
    await signedIn(world, broker, realm)
    const refused = async (channel: string, ...args: unknown[]) => {
      const result = await realm.invoke(channel, ...args)
      return result.type === 'result' && result.status !== 'ok' ? result.message : null
    }
    expect(await refused('pty:create', {})).toBe(NO_TERMINAL)
    expect(await refused('hosts:settingsRead', world.t.machine.id)).toBe(NO_CONFIGURE)
    expect(await refused('made:up')).toBe(UNKNOWN_CHANNEL)
    expect(await refused('pi:command', 'h', { type: 'bash', command: 'ls' })).toBe(BASH_REFUSED)
    expect(await refused('hosts:brainAnswer', world.t.machine.id, {})).toMatch(/unavailable/)
    expect(await refused('hosts:openLane', 7)).toMatch(/valid/)
    expect(world.t.host.executions()).toBe(0)
  })

  it('the ops guard denies an op in band without reaching the Host', async () => {
    const world = brokerWorld()
    const guard = vi.fn((channel: string) =>
      channel === 'ops:run'
        ? { ok: false as const, code: 'forbidden', message: 'Not here.' }
        : { ok: true as const },
    )
    const broker = world.broker({ opsGuard: { admitInvoke: guard } })
    const realm = fakeRealm()
    cleanups.push(world.t.host.stop, () => broker.dispose(), broker.connect(realm.endpoint))
    await signedIn(world, broker, realm)
    const target = { kind: 'remote', hostId: world.t.machine.id }
    expect(
      await realm.invoke('ops:run', target, { op: 'confirm.approve', args: { confirmId: 'c' } }),
    ).toMatchObject({ status: 'ok', value: { status: 'denied', code: 'forbidden' } })
    expect(guard).toHaveBeenCalledWith('ops:run', [target, expect.anything()])
  })

  it('owner change revokes: the document is told, its storage cleared and reloaded', async () => {
    const prefs = memoryPrefs()
    const { world, broker, realm } = started(brokerWorld({ prefs }))
    await signedIn(world, broker, realm)
    await vi.waitFor(() => expect(prefs.data.get(REALM_OWNER_KEY)).toMatch(/^[0-9a-f]{64}$/))
    expect(realm.endpoint.clearStorage).not.toHaveBeenCalled()
    const stale = realm.document
    await realm.invoke('account:signOut')
    await vi.waitFor(() => expect(realm.endpoint.reload).toHaveBeenCalledTimes(1))
    expect(realm.received.some((m) => m.type === 'authority-changed')).toBe(true)
    expect(realm.endpoint.clearStorage).toHaveBeenCalledTimes(1)
    expect(prefs.data.get(REALM_OWNER_KEY)).toBe('')
    expect(realm.post({ type: 'invoke', channel: 'account:get', args: [] })).toBe(false)
    expect(realm.document).toBe(stale)
    expect(await realm.ready()).toMatchObject({ status: 'ok' })
    expect(await realm.invoke('account:get')).toMatchObject({
      value: { account: { status: 'signed-out' } },
    })
  })

  it("a second owner's first document starts with empty page storage; the same owner keeps it", async () => {
    const prefs = memoryPrefs({ [REALM_OWNER_KEY]: 'f'.repeat(64) })
    const { world, broker, realm } = started(brokerWorld({ prefs }))
    await signedIn(world, broker, realm)
    await vi.waitFor(() => expect(realm.endpoint.reload).toHaveBeenCalledTimes(1))
    expect(realm.endpoint.clearStorage).toHaveBeenCalledTimes(1)
    const tag = prefs.data.get(REALM_OWNER_KEY)
    expect(tag).toMatch(/^[0-9a-f]{64}$/)

    const again = brokerWorld({ prefs })
    again.owner.ownerId = world.owner.ownerId
    const second = started(again)
    await signedIn(again, second.broker, second.realm)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(second.realm.endpoint.clearStorage).not.toHaveBeenCalled()
    expect(prefs.data.get(REALM_OWNER_KEY)).toBe(tag)
  })

  it('background fences in-flight calls and refuses Host calls until foreground', async () => {
    const { world, broker, realm } = started()
    await signedIn(world, broker, realm)
    await readyHost(world, realm)
    world.setActive(false)
    expect(realm.received.at(-1)).toMatchObject({ type: 'lifecycle', state: 'background' })
    expect(await realm.invoke('hosts:snapshot')).toMatchObject({
      status: 'not-sent',
      message: NOT_SENT,
    })
    expect(await realm.invoke('app:getPrefs')).toMatchObject({ status: 'ok' })
    world.setActive(true)
    expect(realm.received.at(-1)).toMatchObject({ type: 'lifecycle', state: 'foreground' })
    await readyHost(world, realm)
  })

  it('a call from an old epoch is not sent; a push tap after an account switch goes nowhere', async () => {
    const { world, broker, realm } = started()
    await signedIn(world, broker, realm)
    await readyHost(world, realm)
    const owner = world.owner.ownerId
    expect(broker.openLink({ hostId: world.t.machine.id, laneId: 'l1' }, owner)).toBe(true)
    await vi.waitFor(() => expect(realm.events('openLane')).toHaveLength(1))
    expect(broker.openLink({ hostId: world.t.machine.id, laneId: 'l1' }, 'someone-else')).toBe(
      false,
    )
    expect(broker.openLink({ hostId: 'not-listed', laneId: 'l1' }, owner)).toBe(false)
    world.setActive(false)
    world.setActive(true)
    expect(broker.backRequest()).toMatchObject({ type: 'back', document: realm.document })
  })
})
