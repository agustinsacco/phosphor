import { expect, it } from 'vitest'
import { localMachineLabel, localMachineName } from './local-machine-label'

it('names the local machine "Mac" only on macOS', () => {
  expect(localMachineLabel('darwin')).toBe('This Mac')
  expect(localMachineName('darwin')).toBe('this Mac')
  for (const platform of ['linux', 'win32', '']) {
    expect(localMachineLabel(platform)).toBe('This computer')
    expect(localMachineName(platform)).toBe('this computer')
  }
})
