import { expect, it, vi } from 'vitest'
import { liveSession } from '../../test/live-session-fixture'
import { navigationHint, verifiedHint } from './links'
it('restores no sample, signs in through generated Control, verifies the Host and sends the first prompt exactly once', async () => {
  const t = await liveSession()
  const ui = t.render()
  expect(ui.data.machines).toMatchObject([{ id: t.machine.id, online: true, canCreate: true }])
  expect(ui.data.lanes).toEqual([])
  const key = await ui.create({
    machineId: t.machine.id,
    folderId: t.repositoryId,
    prompt: 'Check the fixture',
  })
  const laneId = t.client.getSnapshot().hosts[0]!.view!.lanes[0]!.laneId
  t.client.selectLane(t.machine.id, laneId)
  await vi.waitFor(() => expect(t.render().data.lanes[0]?.canSend).toBe(true))
  const hint = navigationHint(`phosphor://hosts/${t.machine.id}/lanes/${laneId}`)
  expect(verifiedHint(hint, t.render().data)).toEqual({ key })
  expect(
    verifiedHint(
      navigationHint(`phosphor://hosts/${t.unrelated}/lanes/${laneId}`),
      t.render().data,
    ),
  ).toBeUndefined()
  const old = t.render()
  await old.send(key, 'Second prompt')
  expect(t.host.executions()).toBe(2)
  t.device.set(false)
  expect(t.render().data.lanes).toEqual([])
  expect(verifiedHint(hint, t.render().data)).toBeUndefined()
  await expect(old.send(key, 'late')).rejects.toThrow('State changed')
  expect(t.host.executions()).toBe(2)
  await t.runtime.account.signOut()
  expect(t.session.snapshot().client).toBeUndefined()
  expect(t.calls.every((c) => c.url.includes('.fixture.invalid'))).toBe(true)
})
it('rejects after a biometric prompt if another controller moved the fence; the old decision never reaches the Host', async () => {
  const t = await liveSession()
  const id = await t.client.createLane(t.machine.id, { repositoryId: t.repositoryId })
  t.client.selectLane(t.machine.id, id)
  t.host.openDialog(id)
  await vi.waitFor(() => expect(t.render().data.lanes[0]?.reviews?.[0]?.canDecide).toBe(true))
  const ui = t.render(),
    row = ui.data.lanes[0]!,
    gate = Promise.withResolvers<{ success: boolean }>()
  t.authenticate.mockImplementationOnce(() => gate.promise)
  const decision = ui.lane(row.key, {
    type: 'review',
    reviewId: row.reviews![0]!.id,
    decision: 'approve',
  })
  await vi.waitFor(() => expect(t.authenticate).toHaveBeenCalled())
  await t.client.lane(t.machine.id, id).releaseControl()
  gate.resolve({ success: true })
  await expect(decision).rejects.toThrow('State changed')
  expect(
    t.frames.flat().filter((f) => f.type === 'command' && f.op.type === 'extension_ui_response'),
  ).toEqual([])
})
