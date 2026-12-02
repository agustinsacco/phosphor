import { HOST, REPOSITORY, createFixtureRemote } from './fixture-remote'
import { installFakeBroker, type FakeBrokerControl } from './fake-broker'
import { WIDGET_BRANCH, WIDGET_LANE, widgetPullRequests } from './fixture-widgets'

declare global {
  interface Window {
    fakeBroker: FakeBrokerControl
  }
}

// Test-only entry, never in the packaged realm. The trusted half (remote adapter, fake Host)
// runs here instead of in Hermes; the page half is the real realm entry, unchanged.
const { remote, latency } = await createFixtureRemote()
const deadline = Date.now() + 5000
while ((await remote.api.invoke('hosts:snapshot'))[HOST]?.state !== 'ready') {
  if (Date.now() > deadline) throw new Error('Fake Host did not reach ready')
  await new Promise((resolve) => setTimeout(resolve, 20))
}
// Lanes with a finished turn each, closed again so the page opens them from the list
// (the latency bench alternates between the first two). The last has a pull request on its
// branch, so its header carries the PR pill.
const seeds = [
  { name: 'Seeded lane', prompt: 'Say hello' },
  { name: 'Second lane', prompt: 'Say hello' },
  { name: WIDGET_LANE, prompt: 'Say hello', worktree: { branch: WIDGET_BRANCH } },
]
for (const { name, prompt, worktree } of seeds) {
  const seeded = await remote.api.invoke('hosts:createLane', HOST, {
    repositoryId: REPOSITORY,
    name,
    ...(worktree && { worktree }),
  })
  await remote.api.piCommand(seeded.sessionId, { type: 'prompt', message: prompt })
  await remote.api.invoke('pi:disposeSession', seeded.sessionId)
}
window.fakeBroker = installFakeBroker(remote.api, {
  // The broker's suspension (apps/mobile/src/bridge/broker.ts) after its background grace.
  suspend: () => remote.hosts.suspend(),
  readDirectory: () => remote.refresh(),
  latency,
  local: { 'gh:available': () => true, 'gh:prsForRepo': () => widgetPullRequests() },
})
await import('../../main')
