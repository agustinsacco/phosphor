import { afterEach, expect, it, vi } from 'vitest'
import { otherServiceReadOnlyLine } from '@/stores/localReadOnly'
import {
  consentLine,
  limitsLines,
  lockedHeadline,
  otherServiceLine,
  refusalLines,
} from './localMachineNotice'

afterEach(() => vi.unstubAllGlobals())

const on = (platform: string) => vi.stubGlobal('window', { phosphor: { platform } })
const everyLine = () => [
  lockedHeadline(),
  consentLine(),
  otherServiceLine({}),
  otherServiceReadOnlyLine(),
  ...limitsLines({ folders: 70, lanes: 1200, maxFolders: 64, maxLanes: 1000 }),
  ...refusalLines({ code: 'budget' }),
  ...refusalLines({ code: 'incomplete-archives', count: 3 }),
]

it('names a Mac only on macOS in every move notice', () => {
  on('darwin')
  expect(lockedHeadline()).toMatch(/^This Mac’s lanes are moving/)
  expect(consentLine()).toContain('runs lanes on this Mac')
  expect(otherServiceReadOnlyLine()).toBe(
    'Another Phosphor service runs this Mac’s lanes. See Settings → Advanced.',
  )
  on('linux')
  expect(lockedHeadline()).toMatch(/^This computer’s lanes are moving/)
  expect(consentLine()).toContain('runs lanes on this computer')
  expect(otherServiceLine({ pid: 7 })).toBe(
    'Another Phosphor service (pid 7) runs this computer’s lanes, and Phosphor can’t reach it. Add it as a machine or stop it, then restart Phosphor.',
  )
  for (const line of everyLine()) expect(line).not.toMatch(/\bMac\b/)
})
