import { afterEach, expect, it, vi } from 'vitest'

const platform = Object.getOwnPropertyDescriptor(process, 'platform')!
afterEach(() => {
  Object.defineProperty(process, 'platform', platform)
  vi.resetModules()
})

async function wordsOn(os: NodeJS.Platform) {
  Object.defineProperty(process, 'platform', { value: os })
  vi.resetModules()
  const label = await import('./label')
  const actions = await import('./migration/gate-actions')
  return { ...label, retry: actions.RESTART_TO_RETRY, move: actions.RESTART_TO_MOVE }
}

it('names this Mac on macOS and this computer on Linux, in main’s restart lines too', async () => {
  expect(await wordsOn('darwin')).toMatchObject({
    LOCAL_MACHINE_LABEL: 'This Mac',
    LOCAL_MACHINE_NAME: 'this Mac',
    retry: 'Restart Phosphor to try moving this Mac’s lanes again.',
    move: 'Restart Phosphor to move this Mac’s lanes to the Phosphor service.',
  })
  expect(await wordsOn('linux')).toMatchObject({
    LOCAL_MACHINE_LABEL: 'This computer',
    LOCAL_MACHINE_NAME: 'this computer',
    retry: 'Restart Phosphor to try moving this computer’s lanes again.',
    move: 'Restart Phosphor to move this computer’s lanes to the Phosphor service.',
  })
})
