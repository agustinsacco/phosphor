import { expect, it } from 'vitest'
import type { IpcInvokeChannel } from '@phosphor/shared/ipc'
import { READ_ONLY_REFUSED, refusesWhileReadOnly } from './read-only'

it('names every in-app writer channel the service may own', () => {
  expect([...READ_ONLY_REFUSED].sort()).toEqual([
    'app:createSandbox',
    'app:deleteSandbox',
    'app:renameSandbox',
    'git:addWorktree',
    'git:createLaneWorktree',
    'git:removeWorktree',
    'maintenance:run',
    'pi:createSession',
    'routines:background',
    'routines:delete',
    'routines:run',
    'sessions:appendLabel',
    'sessions:archive',
    'sessions:delete',
    'sessions:forkAt',
    'sessions:forkClaudeLedger',
    'sessions:jump',
    'sessions:purgeArchive',
    'sessions:recreateWorktree',
    'sessions:restoreArchive',
    'sessions:restoreWorktree',
  ])
})

it('keeps reads, Settings, terminals, other machines and diagnostics', () => {
  const open: IpcInvokeChannel[] = [
    'sessions:list',
    'sessions:readTranscript',
    'sessions:readTree',
    'pi:writeConfigFile',
    'pi:patchAgentSettings',
    'pty:create',
    'hosts:createLane',
    'app:localMachineAction',
    'routines:list',
  ]
  for (const channel of open) expect(refusesWhileReadOnly(channel, []), channel).toBe(false)
})

it('refuses a lane move only when This Mac is one of its ends', () => {
  const move = (from: string, to: string) => [
    { source: { machine: from }, target: { machine: to } },
  ]
  expect(refusesWhileReadOnly('hosts:laneMove', move('local', 'host-a'))).toBe(true)
  expect(refusesWhileReadOnly('hosts:laneMove', move('host-a', 'local'))).toBe(true)
  expect(refusesWhileReadOnly('hosts:laneMove', move('host-a', 'host-b'))).toBe(false)
  expect(refusesWhileReadOnly('hosts:laneMovePlan', move('local', 'host-a'))).toBe(false)
})
