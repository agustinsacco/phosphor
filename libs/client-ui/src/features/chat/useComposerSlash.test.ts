import { expect, it } from 'vitest'
import { composerNativeCommands } from './useComposerSlash'

const names = (files: { nativeFiles: boolean; saveFiles: boolean }) =>
  composerNativeCommands('lane', files).map((command) => command.name)

it('offers /export only where this device can keep the file', () => {
  expect(names({ nativeFiles: true, saveFiles: true })).toEqual(['compact', 'export', 'name'])
  expect(names({ nativeFiles: false, saveFiles: true })).toEqual(['compact', 'export', 'name'])
  expect(names({ nativeFiles: false, saveFiles: false })).toEqual(['compact', 'name'])
})
