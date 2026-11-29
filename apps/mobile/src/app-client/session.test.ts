import { expect, it, vi } from 'vitest'
import { liveSession } from '../../test/__fixtures__/live-session-fixture'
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
it('opens one verified listing and reads its bounded inert versions once; a changed revision or owner cannot supply a preview', async () => {
  const t = await liveSession(),
    laneId = await t.client.createLane(t.machine.id, { repositoryId: t.repositoryId }),
    r = t.client.resources
  const texts = ['<script>not executed</script>', 'Updated'],
    versions = texts.map((src, i) => ({
      version: i + 1,
      title: 'Preview',
      createdAt: 0,
      bytes: src.length,
    }))
  t.resource.reply = (f) => {
    if (f.type !== 'call') return
    const version =
      typeof f.params === 'object' && f.params !== null && 'version' in f.params
        ? Number(f.params.version)
        : 0
    const answer =
      f.method === 'artifacts.list'
        ? [{ laneId, slug: 'page', type: 'html', title: 'Preview', versions }]
        : f.method === 'artifacts.read'
          ? { version, content: texts[version - 1] }
          : undefined
    if (answer !== undefined) return { type: 'result', ok: true, id: f.id, data: answer }
  }
  const [listing] = await r.artifacts(t.machine.id)
  const args = [t.machine.id, listing!.key, listing!.revision] as const
  expect(await r.artifactVersions(...args)).toEqual(
    texts.map((source, i) => ({ source, id: `v${i + 1}` })),
  )
  expect(
    t.frames.flat().filter((f) => f.type === 'call' && f.method === 'artifacts.read'),
  ).toHaveLength(2)
  await expect(r.artifactVersions(t.machine.id, listing!.key, 'previous')).rejects.toThrow()
  await expect(r.artifactVersions(t.unrelated, listing!.key, listing!.revision)).rejects.toThrow()
  t.device.set(false)
  await expect(r.artifactVersions(...args)).rejects.toThrow()
})
