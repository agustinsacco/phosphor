import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  brokerWorld,
  fakeRealm,
  memoryPrefs,
  readyHost,
  signedIn,
  startBroker,
  tick,
} from './__fixtures__/broker'
import { REALM_NO_OWNER, REALM_OWNER_KEY } from './broker'
import { NO_TERMINAL, NO_CONFIGURE, SIGN_IN_FIRST, UNKNOWN_CHANNEL } from './channels'
import { BASH_REFUSED } from './decoders'
import { NOT_SENT } from './realm-link'

const cleanups: (() => void)[] = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup()
})

const started = (world = brokerWorld()) => startBroker(cleanups, world)

describe('createBroker over a fake Control and fake Host', () => {
  it('sign-in -> machines -> open lane -> prompt executes exactly once', async () => {
    const { world, realm } = started()
    await signedIn(world, realm)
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
    const { world, realm } = started()
    await signedIn(world, realm)
    await realm.invoke('control:machines')
    await readyHost(world, realm)
    world.control.unauthorized = 1
    await realm.invoke('control:machines')
    await realm.invoke('account:get')
    expect(world.secrets.length).toBeGreaterThanOrEqual(3)
    // Raw texts and reassembled messages: a part stream carries base64.
    const all = `${realm.wire.join('\n')}\n${JSON.stringify(realm.history)}`
    for (const secret of [...world.secrets, 'Bearer ', world.owner.sessionId])
      expect(all).not.toContain(secret)
  })

  it('refuses unadmitted channels with typed text, before the adapter', async () => {
    const { world, realm } = started()
    expect(await realm.ready()).toMatchObject({ status: 'ok', value: { platform: 'linux' } })
    await vi.waitFor(() => expect(world.runtime.account.state().status).toBe('signed-out'))
    expect(await realm.invoke('hosts:snapshot')).toMatchObject({ message: SIGN_IN_FIRST })
    await signedIn(world, realm)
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
    await signedIn(world, realm)
    const target = { kind: 'remote', hostId: world.t.machine.id }
    expect(
      await realm.invoke('ops:run', target, { op: 'confirm.approve', args: { confirmId: 'c' } }),
    ).toMatchObject({ status: 'ok', value: { status: 'denied', code: 'forbidden' } })
    expect(guard).toHaveBeenCalledWith('ops:run', [target, expect.anything()])
  })

  it('owner change revokes: the document is told, its storage cleared and reloaded', async () => {
    const prefs = memoryPrefs({ [REALM_OWNER_KEY]: REALM_NO_OWNER })
    const { world, realm } = started(brokerWorld({ prefs }))
    await signedIn(world, realm)
    await vi.waitFor(() => expect(prefs.data.get(REALM_OWNER_KEY)).toMatch(/^[0-9a-f]{64}$/))
    expect(realm.endpoint.clearStorage).not.toHaveBeenCalled()
    realm.send('account:signOut')
    await vi.waitFor(() => expect(realm.endpoint.reload).toHaveBeenCalledTimes(1))
    expect(realm.history.some((m) => m.type === 'authority-changed')).toBe(true)
    expect(realm.endpoint.clearStorage).toHaveBeenCalledTimes(1)
    expect(prefs.data.get(REALM_OWNER_KEY)).toBe(REALM_NO_OWNER)
    expect(await realm.result(1)).toMatchObject({ status: 'ok' })
    expect(await realm.invoke('account:get')).toMatchObject({
      value: { account: { status: 'signed-out' } },
    })
    expect(realm.failures).toEqual([])
  })

  it("a second owner's first document starts with empty page storage; the same owner keeps it", async () => {
    const prefs = memoryPrefs({ [REALM_OWNER_KEY]: 'f'.repeat(64) })
    const { world, realm } = started(brokerWorld({ prefs }))
    await signedIn(world, realm)
    await vi.waitFor(() => expect(realm.endpoint.reload).toHaveBeenCalledTimes(1))
    expect(realm.endpoint.clearStorage).toHaveBeenCalledTimes(1)
    const tag = prefs.data.get(REALM_OWNER_KEY)
    expect(tag).toMatch(/^[0-9a-f]{64}$/)

    // The same owner relaunches: the vault restores the session, the page storage is kept.
    const again = brokerWorld({ prefs, relaunch: world })
    const second = started(again)
    await second.realm.ready()
    await vi.waitFor(() =>
      expect(again.runtime.account.session()?.ownerId).toBe(world.owner.ownerId),
    )
    await tick()
    expect(second.realm.endpoint.clearStorage).not.toHaveBeenCalled()
    expect(prefs.data.get(REALM_OWNER_KEY)).toBe(tag)
  })

  it('background fences in-flight calls and refuses Host calls until foreground', async () => {
    const { world, realm } = started()
    await signedIn(world, realm)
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

  it('a call stamped with an old epoch is not sent; a tap opens a lane only for its owner', async () => {
    const { world, broker, realm } = started()
    await signedIn(world, realm)
    await readyHost(world, realm)
    const owner = world.owner.ownerId
    expect(broker.openLink({ hostId: world.t.machine.id, laneId: 'l1' }, owner)).toBe(true)
    await vi.waitFor(() => expect(realm.events('openLane')).toHaveLength(1))
    expect(broker.openLink({ hostId: world.t.machine.id, laneId: 'l1' }, 'someone-else')).toBe(
      false,
    )
    expect(broker.openLink({ hostId: 'not-listed', laneId: 'l1' }, owner)).toBe(false)
    const before = realm.received.find((m) => m.type === 'lifecycle')?.epoch ?? 1
    world.setActive(false)
    world.setActive(true)
    realm.post({ type: 'invoke', channel: 'hosts:snapshot', args: [] }, before)
    expect(await realm.result(realm.seq())).toMatchObject({ status: 'not-sent' })
    expect(broker.backRequest()).toMatchObject({ type: 'back', document: realm.document })
  })
})
