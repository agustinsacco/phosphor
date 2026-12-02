import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { OpRefusal } from '@phosphor/session-runtime/ops/builtins'
import { checkoutRefusal, gitCause } from './git-cause'

let folder: string
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'git-cause-'))
})
afterEach(async () => {
  await rm(folder, { recursive: true, force: true })
})

const failed = (props: Record<string, unknown>) => Object.assign(new Error('git failed'), props)

it('keeps not-a-checkout, Git missing, a timeout and a bad revision apart, never echoing Git', () => {
  const cases = [
    [
      failed({
        code: 128,
        stderr: 'fatal: not a git repository (or any of the parent directories): .git',
      }),
      'not a Git checkout',
    ],
    [failed({ code: 'ENOENT', syscall: 'spawn git' }), 'Git is not installed'],
    [failed({ killed: true, signal: 'SIGTERM' }), 'Git took too long'],
    [failed({ code: 128, stderr: "fatal: bad revision 'nope'" }), 'does not know that revision'],
    [
      failed({ code: 128, stderr: "fatal: ambiguous argument 'x': unknown revision" }),
      'does not know that revision',
    ],
  ] as const
  for (const [error, text] of cases) {
    const cause = gitCause(error)
    expect(cause).toBeInstanceOf(OpRefusal)
    expect(cause?.message).toContain(text)
    expect(cause?.message).not.toContain('fatal')
  }
  expect(gitCause(failed({ code: 1, stderr: 'fatal: remote https://x@y' }))).toBeNull()
})

it('names a lane folder outside any checkout when a feature query hid the cause', async () => {
  const hidden = new OpRefusal('unavailable', 'File query failed.')
  await expect(checkoutRefusal(folder, hidden)).rejects.toMatchObject({
    code: 'bad-request',
    message: expect.stringContaining('not a Git checkout'),
  })
})
