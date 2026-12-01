import { randomUUID } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import type { MachineView } from '@phosphor/shared/control-api'
import { enrolledHost } from '../native/__fixtures__/host'
import type { NativeAccountState } from '../native/account'
import type { NativeRuntime } from '../native/runtime'
import { accountView, createBearerControl, toIpc } from './bearer-control'

type Session = { ownerId: string; sessionId: string; clientId: string | null } | null
function fakeRuntime(initial: Session) {
  let session = initial
  const listeners = new Set<() => void>()
  const issueGrant = vi.fn(async () => {
    throw new Error('unused')
  })
  const runtime = {
    account: {
      state: (): NativeAccountState =>
        session
          ? {
              status: 'signed-in',
              user: { id: session.ownerId, login: 'octo', name: null },
              sessionId: session.sessionId,
              remembered: true,
            }
          : { status: 'signed-out' },
      session: () => session,
      subscribe: (fn: () => void) => (listeners.add(fn), () => listeners.delete(fn)),
      signIn: async () => ({ status: 'signing-in' }),
      signOut: async () => {},
      cancelSignIn: () => {},
    },
    ensureClient: async () => ({ ok: true, clientId: session?.clientId ?? '' }),
    identity: {
      sha256: async (b: Uint8Array) => new Uint8Array(createHash('sha256').update(b).digest()),
    },
    scope: () => ({ clientPorts: () => ({ session, issueGrant }) }),
  }
  return {
    runtime: runtime as unknown as NativeRuntime,
    issueGrant,
    set(next: Session) {
      session = next
      for (const fn of [...listeners]) fn()
    },
  }
}
const events = () => ({ changed: vi.fn(), invalidate: vi.fn() })

describe('createBearerControl (contract §2)', () => {
  it('generation bumps on owner, session or client change, invalidating first', () => {
    const owner = { ownerId: 'o', sessionId: 's', clientId: 'c' }
    const f = fakeRuntime(owner)
    const e = events()
    const control = createBearerControl(f.runtime, e)
    expect(control.generation()).toBe(0)
    f.set({ ...owner })
    expect(control.generation()).toBe(0)
    f.set({ ...owner, clientId: 'd' })
    f.set({ ...owner, sessionId: 't', clientId: 'd' })
    f.set({ ...owner, ownerId: 'p', sessionId: 't', clientId: 'd' })
    f.set(null)
    expect(control.generation()).toBe(4)
    expect(e.invalidate.mock.calls).toEqual([['o'], ['o'], ['p'], [null]])
    expect(e.changed).toHaveBeenCalledTimes(5)
    control.dispose()
    f.set(owner)
    expect(control.generation()).toBe(4)
  })

  it('a grant with brainAccess is refused; a backgrounded phone issues none', async () => {
    const f = fakeRuntime({ ownerId: 'o', sessionId: 's', clientId: 'c' })
    let active = true
    const control = createBearerControl(f.runtime, events(), () => active)
    await expect(control.grant('h', ['memory.read' as never])).rejects.toThrow('grant-refused')
    active = false
    await expect(control.grant('h')).rejects.toThrow('offline')
    expect(f.issueGrant).not.toHaveBeenCalled()
    expect(() => control.configure('h')).toThrow('grant-refused')
  })

  it('checkGrant is boundGrant: claims bind this owner, session and client', async () => {
    const owner = { ownerId: randomUUID(), sessionId: randomUUID() }
    const clientId = randomUUID()
    const t = enrolledHost(owner)
    t.host.stop()
    const f = fakeRuntime({ ...owner, clientId })
    const control = createBearerControl(f.runtime, events())
    const machine = { ...t.machine } as MachineView
    await expect(control.checkGrant(t.grant(clientId), machine)).resolves.toBeUndefined()
    await expect(control.checkGrant(t.grant(randomUUID()), machine)).rejects.toThrow(
      'grant-refused',
    )
    await expect(
      control.checkGrant(t.grant(clientId, { sid: randomUUID() }), machine),
    ).rejects.toThrow('grant-refused')
  })

  it('control results map to IPC ControlResult codes with fixed text', async () => {
    expect(toIpc({ ok: true, value: { machineReach: true } }, (v) => v)).toEqual({
      ok: true,
      machineReach: true,
    })
    expect(toIpc<object, object>({ ok: false, code: 'signed-out' }, (v) => v)).toEqual({
      ok: false,
      error: { code: 'signed-out', message: 'Sign in to continue.' },
    })
    expect(toIpc<object, object>({ ok: false, code: 'forbidden' }, (v) => v)).toEqual({
      ok: false,
      error: { code: 'forbidden', message: 'Control request unavailable.' },
    })
    const signedOut = createBearerControl(fakeRuntime(null).runtime, events())
    expect(await signedOut.machines()).toMatchObject({ ok: false, error: { code: 'signed-out' } })
    expect(signedOut.session()).toBeNull()
  })

  it('accountView carries no token and says when the sign-in is not remembered', () => {
    expect(accountView({ status: 'restoring' })).toEqual({ account: { status: 'signing-in' } })
    expect(accountView({ status: 'signed-out', message: 'Ended.' })).toEqual({
      account: { status: 'signed-out', error: 'Ended.' },
    })
    expect(
      accountView({
        status: 'signed-in',
        user: { id: 'u', login: 'octo', name: 'O' },
        sessionId: 's',
        remembered: false,
      }),
    ).toEqual({
      account: {
        status: 'signed-in',
        user: { login: 'octo', name: 'O', email: null },
        remembered: false,
        storageNote: 'Secure storage refused: this sign-in ends when the app closes.',
      },
    })
  })
})
