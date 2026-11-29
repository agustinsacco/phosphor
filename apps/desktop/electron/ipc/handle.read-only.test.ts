import { beforeAll, expect, it, vi, type Mock } from 'vitest'
const main = vi.hoisted(() => ({ handle: vi.fn() }))
vi.mock('electron', () => ({ ipcMain: main }))
vi.mock('./sender-policy', () => ({ admitSender: () => undefined }))
import type { IpcInvokeChannel } from '@shared/ipc'
import {
  IN_APP_READ_ONLY,
  InAppRuntimeRefused,
  decideLocalRuntimeMode,
} from '../local-machine/mode'
import { handle, setRemoteReadRouter } from './handle'

/** `handle()` in-app while the merge question is pending: writers refuse, reads run. */

const SENDER = { sender: { id: 1 } }

beforeAll(() => decideLocalRuntimeMode('in-app', { readOnly: true }))

function registered(channel: IpcInvokeChannel, local: Mock) {
  handle(channel, local)
  const wrapped: unknown = main.handle.mock.calls.at(-1)?.[1]
  if (typeof wrapped !== 'function') throw new Error('Missing handler')
  return (...args: unknown[]): unknown => wrapped(SENDER, ...args)
}

it('refuses an in-app writer with the typed read-only refusal before its handler runs', () => {
  const local = vi.fn()
  const call = registered('sessions:delete', local)
  let refusal: unknown
  try {
    call('/sessions/a.jsonl')
  } catch (error) {
    refusal = error
  }
  expect(refusal).toBeInstanceOf(InAppRuntimeRefused)
  expect(refusal).toMatchObject({ reason: 'read-only', message: IN_APP_READ_ONLY })
  expect(local).not.toHaveBeenCalled()
})

it('runs reads and Settings writes as before', () => {
  const read = vi.fn(() => [])
  expect(registered('sessions:readTranscript', read)('/sessions/a.jsonl')).toEqual([])
  const settings = vi.fn()
  registered('pi:writeConfigFile', settings)('models.json', '{}')
  expect(settings).toHaveBeenCalledOnce()
})

it('serves other machines’ keys through the remote router first', async () => {
  const local = vi.fn()
  setRemoteReadRouter((_windowId, channel, args) =>
    channel === 'sessions:delete' && String(args[0]).startsWith('host:')
      ? { result: Promise.resolve(undefined) }
      : null,
  )
  await expect(registered('sessions:delete', local)('host:mac-2/lane:l-1')).resolves.toBe(undefined)
  expect(local).not.toHaveBeenCalled()
})
