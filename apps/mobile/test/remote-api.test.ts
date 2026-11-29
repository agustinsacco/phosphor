import { compositionSmoke } from '../../../libs/remote-api/src/__fixtures__/composition-smoke'

// jest-expo runs in Node. This exercises the composition, not device Hermes globals.
test('jest-expo (Node) composition smoke reaches ready and creates a lane', async () => {
  await expect(compositionSmoke()).resolves.toEqual({
    state: 'ready',
    target: { kind: 'remote', hostId: '33333333-3333-4333-8333-333333333333' },
  })
})
