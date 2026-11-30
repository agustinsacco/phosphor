import { afterEach, describe, expect, it } from 'vitest'
import type { OpsRunRequest } from '@phosphor/shared/host-protocol-ops'
import {
  brokerWorld,
  deferred,
  fakeRealm,
  readyHost,
  signedIn,
} from '../bridge/__fixtures__/broker'
import { confirmInfo } from '../native/approvals/__fixtures__/expo-host'
import type { ReviewAnswer, ReviewSheet } from '../native/approvals/session'
import { composeWebShell, linkTarget } from './compose'

const cleanups: (() => void)[] = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup()
})

/** The production composition over the broker fixture's fake Control and Host. */
async function composed(answer: (sheet: ReviewSheet) => Promise<ReviewAnswer>) {
  const world = brokerWorld()
  const record = confirmInfo()
  const decisions: OpsRunRequest[] = []
  world.t.host.ops((request) => {
    if (request.op === 'confirm.info')
      return { status: 'ok', text: 'ok', applies: 'now', data: record }
    decisions.push(request)
    return { status: 'ok', text: 'ok', applies: 'now', data: { ...record, state: 'approved' } }
  })
  const sheets: ReviewSheet[] = []
  const dismissed: number[] = []
  const broker = composeWebShell(world.runtime, {
    platform: 'linux',
    socket: world.deps.socket,
    storage: world.deps.storage,
    device: world.deps.device,
    ui: {
      ask: (sheet) => (sheets.push(sheet), answer(sheet)),
      dismiss: () => void dismissed.push(sheets.length),
    },
    now: world.deps.now,
  })
  const realm = fakeRealm()
  const disconnect = broker.connect(realm.endpoint)
  cleanups.push(world.t.host.stop, () => broker.dispose(), disconnect)
  await signedIn(world, realm)
  await readyHost(world, realm)
  const ref = { hostId: world.t.machine.id, confirmId: record.confirmId }
  return { world, broker, realm, decisions, sheets, dismissed, ref, disconnect }
}
const approve = async (sheet: ReviewSheet) => sheet.choices.findIndex((c) => c.tone === 'approve')

describe('composeWebShell: createNativeRuntime → approvals + ops guard → createBroker', () => {
  it('a realm decision is refused before R; a review by reference sends one decision', async () => {
    const t = await composed(approve)
    const target = { kind: 'remote', hostId: t.ref.hostId }
    const raw = await t.realm.invoke('ops:run', target, {
      op: 'confirm.approve',
      args: { confirmId: t.ref.confirmId },
    })
    expect(raw).toMatchObject({ status: 'ok', value: { status: 'denied', code: 'forbidden' } })
    expect(t.decisions).toEqual([])
    t.realm.post({ type: 'approval.review', ref: t.ref })
    expect(await t.realm.result(t.realm.seq(), 4000)).toMatchObject({ value: 'approved' })
    expect(t.sheets).toHaveLength(1)
    expect(t.decisions.map((d) => d.op)).toEqual(['confirm.approve'])
  })

  it('the reviewer reads the broker authority: a disconnected document closes its sheet', async () => {
    const asked = deferred<ReviewAnswer>()
    const t = await composed(() => asked.promise)
    t.realm.post({ type: 'approval.review', ref: t.ref })
    await expect.poll(() => t.sheets.length).toBe(1)
    t.disconnect()
    expect(t.dismissed).toEqual([1])
    asked.resolve(1)
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(t.decisions).toEqual([])
  })
})

describe('linkTarget', () => {
  it('maps the app links the broker can open; anything else opens nothing', () => {
    expect(linkTarget('phosphor://')).toEqual({ to: 'home' })
    const hostId = '33333333-3333-4333-8333-333333333333'
    const laneId = '55555555-5555-4555-8555-555555555555'
    expect(linkTarget(`phosphor://hosts/${hostId}/lanes/${laneId}`)).toEqual({ hostId, laneId })
    expect(linkTarget('phosphor://auth/callback?code=x')).toBeNull()
    expect(linkTarget('https://example.com/')).toBeNull()
  })
})
