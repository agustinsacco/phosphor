import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import { backupExcluder } from './backup-exclusion'

function fakeRun() {
  const children: EventEmitter[] = []
  const run = vi.fn(() => {
    const child = new EventEmitter()
    children.push(child)
    return child
  })
  return { run, children }
}

describe('backupExcluder', () => {
  it('asks tmutil once per folder on macOS, with no shell and no administrator flag', () => {
    const { run } = fakeRun()
    const exclude = backupExcluder('darwin', vi.fn(), run)
    exclude('/u/Phosphor/account')
    exclude('/u/Phosphor/account')
    exclude('/u/Phosphor/daemon')
    expect(run.mock.calls).toEqual([
      [
        '/usr/bin/tmutil',
        ['addexclusion', '/u/Phosphor/account'],
        { stdio: 'ignore', shell: false },
      ],
      [
        '/usr/bin/tmutil',
        ['addexclusion', '/u/Phosphor/daemon'],
        { stdio: 'ignore', shell: false },
      ],
    ])
  })

  it('does nothing off macOS', () => {
    const { run } = fakeRun()
    backupExcluder('linux', vi.fn(), run)('/u/.config/Phosphor/account')
    expect(run).not.toHaveBeenCalled()
  })

  it('logs a failure by folder name only, and never throws', () => {
    const { run, children } = fakeRun()
    const log = vi.fn()
    const exclude = backupExcluder('darwin', log, run)
    exclude('/u/Phosphor/account')
    exclude('/u/Phosphor/daemon')
    children[0]!.emit('exit', 0)
    children[1]!.emit('exit', 1)
    expect(log.mock.calls).toEqual([['could not exclude daemon from Time Machine']])
    const throwing = backupExcluder('darwin', log, () => {
      throw new Error('spawn EACCES')
    })
    expect(() => throwing('/u/Phosphor/other')).not.toThrow()
    children[0]!.emit('error', new Error('late'))
    expect(log.mock.calls.at(-1)).toEqual(['could not exclude account from Time Machine'])
  })
})
