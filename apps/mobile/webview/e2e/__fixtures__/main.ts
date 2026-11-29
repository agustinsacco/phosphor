import { HOST, REPOSITORY, createFixtureRemote } from './fixture-remote'
import { installFakeBroker, type FakeBrokerControl } from './fake-broker'

declare global {
  interface Window {
    fakeBroker: FakeBrokerControl
  }
}

// Test-only entry, never in the packaged realm. The trusted half (remote adapter, fake Host)
// runs here instead of in Hermes; the page half is the real realm entry, unchanged.
const { remote } = await createFixtureRemote()
const deadline = Date.now() + 5000
while ((await remote.api.invoke('hosts:snapshot'))[HOST]?.state !== 'ready') {
  if (Date.now() > deadline) throw new Error('Fake Host did not reach ready')
  await new Promise((resolve) => setTimeout(resolve, 20))
}
// Two lanes with a finished turn each, closed again so the page opens them from the list
// (the latency bench alternates between them).
for (const name of ['Seeded lane', 'Second lane']) {
  const seeded = await remote.api.invoke('hosts:createLane', HOST, {
    repositoryId: REPOSITORY,
    name,
  })
  await remote.api.piCommand(seeded.sessionId, { type: 'prompt', message: 'Say hello' })
  await remote.api.invoke('pi:disposeSession', seeded.sessionId)
}
window.fakeBroker = installFakeBroker(remote.api)
await import('../../main')
